import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { after, test } from 'node:test';
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare';

const origin = 'https://remote.example';
const id = () => randomBytes(16).toString('hex');
const secret = id(), turnKey = id(), turnToken = id();
const auth = (room, key = secret) => ({ Authorization: 'Bearer ' + key, 'X-SideScreen-Room': room });
const turnCalls = [];
const createWorker = bindings => new Miniflare(convertV4MiniflareOptions({
    modules: true,
    scriptPath: 'src/index.js',
    compatibilityDate: '2026-05-20',
    bindings,
    durableObjects: { ROOMS: 'Room' },
    outboundService: async request => {
        turnCalls.push([request.url, request.method, request.headers.get('Authorization'), await request.json()]);
        if (turnCalls.length > 1) return new Response(turnToken, { status: 401 });
        return Response.json({ iceServers: [
            { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
            { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'],
                username: 'user', credential: 'short-lived' },
        ] }, { status: 201 });
    },
}));
const worker = createWorker({ HOST_SECRET: secret, TURN_KEY_ID: turnKey, TURN_KEY_API_TOKEN: turnToken });
after(() => worker.dispose());

const request = (path, init) => worker.dispatchFetch(origin + path, init);
async function socket(path, headers) {
    const response = await request(path, { headers: { Upgrade: 'websocket', ...headers } });
    assert.equal(response.status, 101);
    response.webSocket.accept();
    return response.webSocket;
}
async function read(ws) {
    const [event] = await once(ws, 'message', { signal: AbortSignal.timeout(5000) });
    return event.data;
}
async function connect(room) {
    const host = await socket('/host', auth(room));
    assert.equal(JSON.parse(await read(host)).type, 'ready');
    return host;
}

test('private routes require host credentials and public rooms only expose viewer routes', async () => {
    const room = id();
    assert.equal((await request('/host', { headers: { Upgrade: 'websocket' } })).status, 403);
    assert.equal((await request('/ice', { method: 'POST', headers: auth('invalid') })).status, 403);
    assert.equal((await request('/ice', { method: 'POST', headers: auth(room, id()) })).status, 403);
    assert.equal((await request('/pending/' + id(), { headers: { ...auth(room), Authorization: 'Bearer ' + id() } })).status, 403);
    assert.equal((await request('/r/' + room + '/transfer')).status, 403);
    assert.equal((await request('/r/' + room + '/?q=' + 'x'.repeat(4097))).status, 414);
    assert.equal(turnCalls.length, 0);
    for (const path of ['/wallet/', '/wallet/config.json', '/ice', '/host', '/pending/' + id()]) {
        assert.equal((await request('/r/' + room + path)).status, 404);
    }
    const denied = await request('/r/' + room + '/connect', { headers: { Upgrade: 'websocket', Origin: 'https://elsewhere.example' } });
    assert.equal(denied.status, 403);
    assert.equal((await request('/r/' + room + '/')).status, 503);
});

test('valid host secrets allow STUN without TURN, and partial TURN settings fail locally', async () => {
    const cases = [
        [{}, 403], // A fresh Git import has no runtime secret until the owner sets it.
        [{ HOST_SECRET: 'abcde' }, 403],
        [{ HOST_SECRET: 'ab cde' }, 403],
        [{ HOST_SECRET: 'ABC!23' }, 200],
        [{ HOST_SECRET: 'x'.repeat(512) }, 200],
        [{ HOST_SECRET: 'x'.repeat(513) }, 403],
        [{ HOST_SECRET: secret, TURN_KEY_ID: '', TURN_KEY_API_TOKEN: '' }, 200],
        [{ HOST_SECRET: secret, TURN_KEY_ID: turnKey }, 503],
        [{ HOST_SECRET: secret, TURN_KEY_API_TOKEN: turnToken }, 503],
    ];
    for (const [bindings, status] of cases) {
        const instance = createWorker(bindings);
        try {
            const headers = auth(id(), bindings.HOST_SECRET);
            const response = await instance.dispatchFetch(origin + '/ice', { method: 'POST', headers });
            assert.equal(response.status, status);
            if (status === 200) {
                assert.equal(response.headers.get('cache-control'), 'no-store');
                assert.deepEqual(await response.json(), [
                    { urls: ['stun:stun.cloudflare.com:3478'], username: '', credential: '' },
                ]);
            }
        } finally {
            await instance.dispose();
        }
    }
    assert.equal(turnCalls.length, 0);
});

test('only short-lived ICE credentials go to the host and TURN errors cannot expose secrets', async () => {
    const issue = () => request('/ice', { method: 'POST', headers: auth(id()) });
    const response = await issue();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), [
        { urls: ['stun:stun.cloudflare.com:3478'], username: '', credential: '' },
        { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'],
            username: 'user', credential: 'short-lived' },
    ]);
    assert.deepEqual(turnCalls, [[`https://rtc.live.cloudflare.com/v1/turn/keys/${turnKey}/credentials/generate-ice-servers`,
        'POST', 'Bearer ' + turnToken, { ttl: 86400 }]]);
    const error = await issue();
    assert.equal(error.status, 502);
    assert.ok(!(await error.text()).includes(turnToken));
});

test('each viewer gets its own bidirectional text channel and both ends close together', async () => {
    const room = id(), host = await connect(room);
    host.send('ping');
    assert.equal(await read(host), 'pong');
    async function join() {
        const opening = socket('/r/' + room + '/connect', { Origin: origin });
        const invite = JSON.parse(await read(host));
        assert.equal(invite.type, 'connect');
        assert.match(invite.id, /^[a-f0-9]{32}$/);
        assert.ok(invite.ip);
        const peer = await socket('/peer/' + invite.id, auth(room));
        return { viewer: await opening, peer };
    }
    const a = await join(), b = await join();
    a.viewer.send('hello');
    b.viewer.send('reconnect');
    assert.deepEqual(await Promise.all([read(a.peer), read(b.peer)]), ['hello', 'reconnect']);
    b.peer.send('offer');
    assert.equal(await read(b.viewer), 'offer');
    const closed = once(a.peer, 'close');
    a.viewer.close();
    await closed;
    const invalid = once(b.viewer, 'close');
    b.viewer.send(new Uint8Array([1, 2, 3]));
    await invalid;
    host.close();
});

test('route concurrent HTTP requests to the right room and stream upload and download in both directions', async () => {
    const room = id(), host = await connect(room);
    const base = '/r/' + room, token = 'Bearer ' + id();
    const body = randomBytes(1024 * 1024);
    const download = request(base + '/transfer/19', { headers: { Authorization: token } });
    const get = JSON.parse(await read(host));
    assert.deepEqual(get, { type: 'http', id: get.id, path: '/transfer/19', method: 'GET', authorization: token });
    const upload = request(base + '/transfer?name=data.bin', { method: 'POST', headers: { Authorization: token }, body });
    const post = JSON.parse(await read(host));
    assert.deepEqual(post, { type: 'http', id: post.id, path: '/transfer?name=data.bin', method: 'POST', authorization: token });
    const url = '/pending/' + post.id;
    assert.equal((await request(url, { headers: auth(id()) })).status, 404);
    const received = await request(url, { headers: auth(room) });
    assert.deepEqual(Buffer.from(await received.arrayBuffer()), body);
    assert.equal((await request(url, { headers: auth(room) })).status, 404);
    const done = await request(url + '?status=204', { method: 'POST', headers: auth(room) });
    assert.ok(done.ok);
    assert.equal((await upload).status, 204);
    const sending = request('/pending/' + get.id + '?status=200', { method: 'POST',
        headers: { ...auth(room), 'Content-Type': 'application/octet-stream', 'Set-Cookie': 'hidden' }, body });
    const file = await download;
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('cache-control'), 'no-store');
    assert.equal(file.headers.get('set-cookie'), null);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), body);
    assert.ok((await sending).ok);
    host.close();
});

test('host disconnection unblocks in-flight requests and closes paired sockets', async () => {
    const room = id(), host = await connect(room);
    const opening = socket('/r/' + room + '/connect', { Origin: origin });
    const peer = await socket('/peer/' + JSON.parse(await read(host)).id, auth(room));
    const viewer = await opening;
    const waiting = request('/r/' + room + '/');
    assert.equal(JSON.parse(await read(host)).path, '/');
    const closed = Promise.all([once(viewer, 'close'), once(peer, 'close')]);
    host.close();
    assert.equal((await waiting).status, 503);
    await closed;
});

test('same-room reconnect replaces a stale host without later closing the new host', async () => {
    const room = id(), first = await connect(room);
    const oldClosed = once(first, 'close');
    const second = await connect(room);
    await oldClosed;
    second.send('ping');
    assert.equal(await read(second), 'pong');
    const page = request('/r/' + room + '/', { headers: { Authorization: 'Bearer never-forward' } });
    const job = JSON.parse(await read(second));
    assert.equal(job.authorization, '');
    const sending = request('/pending/' + job.id + '?status=200', {
        method: 'POST', headers: { ...auth(room), 'Content-Type': 'text/html' }, body: 'Ready',
    });
    const response = await page;
    assert.equal(response.headers.get('X-Frame-Options'), 'DENY');
    assert.equal(await response.text(), 'Ready');
    assert.ok((await sending).ok);
    second.close();
});
