/** 公开房号只用于路由。席位凭据随握手传入，服务端只回显协议版本。 */
export function getSeat(request: Request): string | null {
  const protocols = request.headers.get("Sec-WebSocket-Protocol")?.split(",").map(s => s.trim());
  if (!protocols || protocols.length !== 2 || protocols[0] !== "cg-v2") return null;
  return /^seat\.([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(protocols[1])?.[1] ?? null;
}
