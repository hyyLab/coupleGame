/** 只由 Worker 和匹配队列调用。公开房间码不携带席位凭据。 */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export async function createRoom(rooms: DurableObjectNamespace, seats?: [string, string]): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    const roomId = Array.from(bytes, (n) => ALPHABET[n % ALPHABET.length]).join("");
    const stub = rooms.get(rooms.idFromName(roomId));
    const response = await stub.fetch(`https://room.internal/init?roomId=${roomId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seats }),
    });
    if (response.ok) return roomId;
    if (response.status !== 409) break;
  }
  throw new Error("暂时无法创建房间，请重试");
}
