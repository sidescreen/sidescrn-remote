import { DurableObject } from 'cloudflare:workers';

const encoder = new TextEncoder();
const noStore = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
};
const empty = status => new Response(null, { status, headers: noStore });
const viewerPath = /^\/r\/([a-f0-9]{32})(\/(?:viewer\.js|brand-mark\.png|displays|transfer(?:\/\d{1,10})?|connect)?)$/;
const hostPath = /^\/(?:host|ice|(?:peer|pending)\/[a-f0-9]{32})$/;

function authorized(secret, header) {
    if (!secret || !/^[!-~]{6,512}$/.test(secret)) return false;
    const expected = encoder.encode('Bearer ' + secret);
    const actual = encoder.encode(header ?? '');
    return actual.length === expected.length && crypto.subtle.timingSafeEqual(expected, actual);
}

async function iceServers(env) {
    const key = env.TURN_KEY_ID?.trim(), token = env.TURN_KEY_API_TOKEN?.trim();
    if (!key && !token) {
        return Response.json([{ urls: ['stun:stun.cloudflare.com:3478'], username: '', credential: '' }], { headers: noStore });
    }
    if (!key || !token) return empty(503);
    const url = 'https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(key)
        + '/credentials/generate-ice-servers';
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ttl: 86400 }),
            redirect: 'manual',
            signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) return empty(502);
        const { iceServers } = await response.json();
        const servers = iceServers.map(({ urls, username = '', credential = '' }) => ({
            urls: urls.filter(url => !/:53(?:\?|$)/.test(url)), username, credential,
        })).filter(server => server.urls.length);
        if (!servers.some(s => s.username && s.credential && s.urls.some(url => /^turns?:/.test(url)))) return empty(502);
        return Response.json(servers, { headers: noStore });
    } catch {
        // Never forward upstream error pages or key material.
        return empty(502);
    }
}

export default {
    fetch(request, env) {
        const url = new URL(request.url);
        const { method, headers } = request;
        const upgrade = headers.get('Upgrade')?.toLowerCase() === 'websocket';
        const viewer = viewerPath.exec(url.pathname);
        let room;
        if (viewer) {
            const [, name, path] = viewer;
            room = name;
            if (method !== 'GET' && !(path === '/transfer' && method === 'POST')) return empty(405);
            if (upgrade !== (path === '/connect')) return empty(400);
            if (upgrade && headers.get('Origin') !== url.origin) return empty(403);
            if (path.startsWith('/transfer') && !/^Bearer [a-f0-9]{32}$/.test(headers.get('Authorization'))) return empty(403);
            if (url.search.length > 4096) return empty(414);
            if (Number(headers.get('Content-Length')) > 64 * 1024 * 1024) return empty(413);
        } else {
            if (!hostPath.test(url.pathname)) return empty(404);
            room = headers.get('X-SideScreen-Room');
            if (!/^[a-f0-9]{32}$/.test(room) || !authorized(env.HOST_SECRET, headers.get('Authorization'))) return empty(403);
            if (url.pathname === '/ice') return method === 'POST' ? iceServers(env) : empty(405);
            if (url.pathname.startsWith('/pending/')) {
                if (upgrade || (method !== 'GET' && method !== 'POST')) return empty(405);
            } else if (!upgrade || method !== 'GET') return empty(400);
        }
        return env.ROOMS.getByName(room).fetch(request);
    },
};

export class Room extends DurableObject {
    // Only pending HTTP requests and upgrades need memory. Connected WebSockets
    // keep their pairing tags across hibernation, including idle host heartbeats.
    pending = new Map();

    constructor(ctx, env) {
        super(ctx, env);
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }

    accept(tag) {
        const { 0: client, 1: server } = new WebSocketPair();
        this.ctx.acceptWebSocket(server, [tag]);
        if (tag === 'host') server.send('{"type":"ready"}');
        return new Response(null, { status: 101, webSocket: client });
    }

    fetch(request) {
        const url = new URL(request.url);
        const host = this.ctx.getWebSockets('host').find(socket => socket.readyState === WebSocket.OPEN);
        if (url.pathname === '/host') {
            this.disconnect();
            return this.accept('host');
        }
        const viewer = viewerPath.exec(url.pathname);
        if (!viewer) return this.reply(request, url);
        if (!host) return empty(503);
        if (this.pending.size >= 32 || this.ctx.getWebSockets().length >= 129) return empty(429);
        const id = crypto.randomUUID().replaceAll('-', '');
        const path = viewer[2], connect = path === '/connect';
        const message = connect
            ? { type: 'connect', id, ip: request.headers.get('CF-Connecting-IP') || '127.0.0.1' }
            : { type: 'http', id, method: request.method, path: path + url.search,
                authorization: path.startsWith('/transfer') ? request.headers.get('Authorization') : '' };
        host.send(JSON.stringify(message));
        // Delay the viewer's upgrade until the host attaches, so no early hello is lost.
        return new Promise(resolve => {
            const timer = setTimeout(() => finish(empty(504)), connect ? 12000 : 120000);
            const finish = response => {
                clearTimeout(timer);
                this.pending.delete(id);
                resolve(response);
            };
            this.pending.set(id, { finish, connect, path, upload: request.method === 'POST', body: request.body });
        });
    }

    async reply(request, url) {
        const [, kind, id] = url.pathname.split('/');
        const job = this.pending.get(id);
        if (!job || job.connect !== (kind === 'peer')) return empty(404);
        if (job.connect) {
            job.finish(this.accept(id));
            return this.accept(id);
        }
        if (request.method === 'GET') {
            if (!job.upload) return empty(404);
            job.upload = false;
            return new Response(job.body, { headers: noStore });
        }
        const status = Number(url.searchParams.get('status'));
        if (!Number.isInteger(status) || (status !== 200 && status !== 204 && (status < 400 || status > 599))) {
            return empty(400);
        }
        if (status !== 200 || !request.body) {
            job.finish(empty(status));
            return empty(204);
        }
        const headers = { ...noStore, 'Content-Type': request.headers.get('Content-Type') || 'application/octet-stream' };
        if (job.path.startsWith('/transfer/')) headers['Content-Disposition'] = 'attachment';
        // Keep the host POST alive while the viewer drains the file. Never buffer it in the isolate.
        const { readable, writable } = new IdentityTransformStream();
        job.finish(new Response(readable, { status, headers }));
        await request.body.pipeTo(writable);
        return empty(204);
    }

    webSocketMessage(socket, data) {
        const [tag] = this.ctx.getTags(socket);
        if (tag === 'host' || typeof data !== 'string'
            || data.length > 96 * 1024 || encoder.encode(data).length > 96 * 1024) {
            socket.close(1008, 'Invalid message');
            return;
        }
        const other = this.ctx.getWebSockets(tag).find(ws => ws !== socket);
        if (other?.readyState === WebSocket.OPEN) other.send(data);
        else socket.close(1000, 'Peer offline');
    }

    webSocketClose(socket) {
        const [tag] = this.ctx.getTags(socket);
        socket.close(1000);
        if (tag === 'host') {
            if (!this.ctx.getWebSockets('host').some(ws => ws.readyState === WebSocket.OPEN)) this.disconnect();
        } else {
            for (const ws of this.ctx.getWebSockets(tag)) ws.close(1000);
        }
    }

    webSocketError(socket) {
        this.webSocketClose(socket);
    }

    disconnect() {
        for (const job of this.pending.values()) job.finish(empty(503));
        for (const ws of this.ctx.getWebSockets()) ws.close(1000);
    }
}
