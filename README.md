# SideScreen Remote

Connect a SideScreen host to a browser on a different network. Deploy this Worker to **your own Cloudflare account**. The host makes outbound connections, so you do not need inbound port forwarding, a public IP, or an extra app on the tablet.

[中文说明](#中文说明)

## Deploy

1. [**Fork on GitHub**](https://github.com/sidescreen/sidescrn-remote/fork). Select your account, keep the name `sidescrn-remote` and click **Create fork**. If you already have a copy, use it.
2. Open [**Workers & Pages**](https://dash.cloudflare.com/?to=/:account/workers-and-pages) in Cloudflare. Choose **Create application → GitHub**. When GitHub asks which repositories Cloudflare can access, choose **Only select repositories** and select your fork, `<your-account>/sidescrn-remote`. If the fork is missing, [configure the Cloudflare Workers & Pages app](https://github.com/settings/installations) to include it.
3. Back in Cloudflare, select your fork. Keep the Worker name `sidescrn-remote` to match `wrangler.jsonc`. Leave the build command empty, use `npx wrangler deploy` as the deploy command and select **Save and Deploy**.
4. Open the deployed Worker's **Settings**. At the top, find **Runtime variables and secrets** and select **Production → Add variable**. Set **Key** to `HOST_SECRET` and **Value** to a private secret of your choice (6–512 printable ASCII characters without spaces). Check **Secret** and click **Add 1 variable and deploy**.
5. In SideScreen, open **Remote**. Enter the Worker's HTTPS address, for example `https://sidescrn-remote.example.workers.dev`, and the same host secret. Select **Save and enable**.

**Host connection denied (403)?** Check that `HOST_SECRET` appears under **Runtime variables and secrets → Production** and matches SideScreen. A secret set only under **Builds → Variables and secrets** is [unavailable to the running Worker](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/). Once you deploy the correct value, SideScreen retries automatically.

Open the link or QR code shown in SideScreen on the other device. The Worker root returns 404 by design. Request a display, compare the six-digit pairing codes and approve the request on the host. Remote video requires H.264 on both devices. Local connections work independently.

## Optional TURN relay

By default, SideScreen uses public STUN to find a direct video connection. If the networks prevent a direct connection, the video cannot start. TURN lets Cloudflare relay the encrypted video in that case. Relay traffic may incur charges.

1. In **Realtime → TURN Server**, [create a TURN key](https://developers.cloudflare.com/realtime/turn/generate-credentials/) and save the ID and secret.
2. In **Settings → Runtime variables and secrets → Production**, add both values and check **Secret** for each. Set `TURN_KEY_ID` to the key ID (`uid`) and `TURN_KEY_API_TOKEN` to the key secret (`secret`). Deploy the changes, then reconnect. Leave both unset for direct video only.

Keep the TURN key on the Worker. Never paste your Cloudflare account API token into these fields. Do not put secrets in a repository, a URL or a screenshot.

## Traffic, privacy and cost

- With TURN enabled, the Worker requests temporary credentials after host approval. An approved viewer can use these credentials until they expire (24 hours). Removal ends the SideScreen session. It does not revoke previously issued TURN credentials.
- The Worker stays connected for the viewer page, pairing, WebRTC signaling, input, texts and files, even when video is direct. These connections use HTTPS/WSS and terminate at Cloudflare. Only use a Worker you control. The Worker forwards the host's own viewer assets and keeps pending requests in memory. It has no route to the desktop wallet or arbitrary local services.
- Treat the invite link as private. Anyone with it can request a connection and list available mirror sources. Verify the pairing code before approval. **Disable and clear settings** on the host to disconnect and invalidate the link. Re-enabling generates a new link. Protect the desktop preferences file, which contains the host secret while enabled.
- A leaked host secret can let someone register hosts or mint TURN credentials. Rotate it on the Worker and reconfigure the desktop app. If a TURN key leaks, revoke it in Cloudflare and replace both TURN values. Monitor [Realtime usage](https://developers.cloudflare.com/realtime/sfu/platform/pricing/), [Workers](https://developers.cloudflare.com/workers/platform/pricing/) and [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) in your account. Relaying video may incur charges.
- The desktop host currently needs outbound IPv4 UDP for WebRTC. The browser can also connect to TURN over TCP/TLS. If the host's network blocks all outbound UDP, remote video may fail even with TURN.

## Local development and CLI deployment

Use Node.js 22.12+ and npm. Tests use local Workers emulation and mock the credential service.

```sh
npm ci
npm test
cp .dev.vars.example .dev.vars
```

Set `HOST_SECRET` in the ignored `.dev.vars` file. For TURN, also add `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`. Keep that file private. Run `npm run dev` for local Worker development. The desktop app requires an HTTPS deployment.

```sh
npx wrangler login
npm run deploy -- --secrets-file .dev.vars
```

## 中文说明

1. [**在 GitHub 上 Fork 仓库**](https://github.com/sidescreen/sidescrn-remote/fork)。选择自己的账号，保留仓库名 `sidescrn-remote`，点 **Create fork**。已有副本可跳过这一步。
2. 打开 Cloudflare 的 [**Workers & Pages**](https://dash.cloudflare.com/?to=/:account/workers-and-pages)，选 **Create application → GitHub**。GitHub 询问仓库访问权限时，选 **Only select repositories**，只勾选 `你的账号/sidescrn-remote`。若看不到副本，前往 [GitHub 应用设置](https://github.com/settings/installations)，在 **Cloudflare Workers & Pages → Configure** 中添加该仓库。
3. 回到 Cloudflare，选择刚 Fork 的仓库。Worker 名称保留 `sidescrn-remote`，须与 `wrangler.jsonc` 一致。构建命令留空，部署命令用 `npx wrangler deploy`，点 **Save and Deploy**。
4. 部署完成后打开 Worker 的 **Settings**，在页面顶部找到 **Runtime variables and secrets**，选 **Production → Add variable**。**Key** 填 `HOST_SECRET`，**Value** 填自己的密钥（6 至 512 位，可用英文字母、数字和英文符号，不含空格）。勾选 **Secret**，点 **Add 1 variable and deploy**。
5. 在 SideScreen 的「远程连接」填写 Worker 的 HTTPS 根地址和同一个主机密钥，点「保存并启用」。

**主机连接返回 403？** 检查 **Runtime variables and secrets → Production** 下是否有 `HOST_SECRET`，并确认它与 SideScreen 中的密钥一致。只填在 **Builds → Variables and secrets** 时，Worker [运行时读不到该密钥](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)。部署正确的值后，SideScreen 会自动重试。

用副屏扫码或打开 SideScreen 生成的邀请链接。直接访问 Worker 根地址会返回 404。副屏申请连接后，在主机核对六位配对码并批准。外网仅使用 H.264，主机需允许 IPv4 UDP 出站。

### 可选的 TURN 中转

默认使用公共 STUN 帮助两端直连，无需开通 TURN。两端网络无法直连时，画面就无法传输。启用 TURN 后，Cloudflare 可在这种情况下中转加密视频，可能产生流量费用。

1. 在 Cloudflare 的 **Realtime → TURN Server** [创建 TURN 密钥](https://developers.cloudflare.com/realtime/turn/generate-credentials/)，保存 ID 和密钥。
2. 在 **Settings → Runtime variables and secrets → Production** 中新增两项，分别勾选 **Secret**。将 ID 填入 `TURN_KEY_ID`，将密钥填入 `TURN_KEY_API_TOKEN`，部署后重新连接。两项都只填在 Worker 里。只用直连时，两项都不用填。

### 隐私和费用

邀请链接允许查看镜像来源列表和申请连接，请勿公开。停用并清除配置后旧链接失效。主机密钥保存在本机偏好文件中。即使画面直连，配对、信令、触控、文字和文件也会经过你部署的 Worker。启用 TURN 后，已批准的浏览器获得的临时凭证有效期为 24 小时，移除设备不会提前撤销凭证。请在自己的 Cloudflare 账号中查看用量。
