# SideScreen Remote

Connect a SideScreen host to a browser on a different network. Deploy this Worker to **your own Cloudflare account**. The host makes outbound connections, so you do not need inbound port forwarding, a public IP, or an extra app on the tablet.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sidescreen/sidescrn-remote)

[中文说明](#中文说明)

## Deploy

1. In the Cloudflare dashboard, go to **Realtime → TURN Server** and [create a TURN key](https://developers.cloudflare.com/realtime/turn/generate-credentials/). Save the key ID and secret when shown.
2. Generate a separate host secret. Use a password manager to generate 64 random letters and digits, or run `openssl rand -hex 32`.
3. Click **Deploy to Cloudflare** above, connect your Git provider and enter the three secrets below. The [deployment wizard](https://developers.cloudflare.com/workers/platform/deploy-buttons/) creates the Worker and its Durable Object binding. Keep the default deploy command.
4. Open **Remote** in the SideScreen desktop app. Paste the HTTPS Worker origin, for example `https://sidescrn-remote.example.workers.dev`, and the host secret. Select **Save and enable**. The Worker root deliberately returns 404. Use the link or QR code shown in SideScreen.
5. Open the link in the other device's browser. Request a display, compare the six-digit codes and approve the request on the host. Remote video requires H.264 on both devices. Local connections work independently.

| Deployment secret | What to enter | Where it belongs |
| --- | --- | --- |
| `HOST_SECRET` | Your random host secret, 32–512 printable ASCII characters without spaces | Worker and desktop app |
| `TURN_KEY_ID` | TURN key ID (`uid`) | Worker only |
| `TURN_KEY_API_TOKEN` | TURN key secret (`secret`) | Worker only |

Never paste your Cloudflare account API token into these fields. Do not put secrets in a repository, a URL or a screenshot.

## Traffic, privacy and cost

- WebRTC tries direct H.264 video first. If peers cannot connect directly, Cloudflare Realtime TURN can relay encrypted video. The Worker requests temporary ICE credentials after host approval. An approved viewer can use these credentials until they expire (24 hours). Removal ends the SideScreen session. It does not revoke previously issued TURN credentials.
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

Fill in the three values in the ignored `.dev.vars` file. Keep that file private. Run `npm run dev` for local Worker development. The desktop app requires an HTTPS deployment.

```sh
npx wrangler login
npm run deploy -- --secrets-file .dev.vars
```

## 中文说明

1. 在 Cloudflare 控制台的 **Realtime → TURN Server** 创建 TURN 密钥，保存 ID 和只显示一次的密钥。另用密码管理器生成 64 位随机字母数字串作为主机密钥。
2. 点击页首 **Deploy to Cloudflare**，按提示填写三个密钥。主机密钥填入 `HOST_SECRET`，TURN 的 ID 和密钥分别填入 `TURN_KEY_ID` 和 `TURN_KEY_API_TOKEN`。部署向导会创建 Worker 和 Durable Object。
3. 在 SideScreen 的「远程连接」填写部署后的 HTTPS 根地址和主机密钥，点「保存并启用」。直接访问根地址会返回 404，请使用应用生成的邀请链接或二维码。
4. 副屏浏览器申请连接，在主机核对六位配对码后批准。外网仅使用 H.264，优先直连，直连失败后由 TURN 中转。主机需要能发出 IPv4 UDP 流量。

邀请链接允许查看镜像来源列表和申请连接，请勿公开。停用并清除配置后旧链接失效。主机密钥保存在本机偏好文件中。即使画面直连，配对、信令、触控、文字和文件也会经过你部署的 Worker。已批准的浏览器获得的临时 TURN 凭证有效期为 24 小时，移除设备不会提前撤销凭证。中转和服务用量可能产生费用，请在自己的 Cloudflare 账号中查看用量。
