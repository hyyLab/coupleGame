// Independent reference decoder for the browser and WebSocket tests. Keep
// previous samples intact for before/after assertions, including on reconnect.
export function reader() {
  let state, seq;
  return packet => {
    if (packet.type === "state") {
      state = packet.state;
    } else if (packet.type === "delta") {
      if (!state || packet.base !== seq || packet.seq !== seq + 1) throw Error("sequence gap");
      state = structuredClone(state);
      for (const [path, ...value] of packet.changes) {
        let parent = state;
        for (const key of path.slice(0, -1)) parent = parent[key];
        if (value.length) parent[path.at(-1)] = value[0];
        else delete parent[path.at(-1)];
      }
      if (packet.log) state.log = packet.log.prepend.concat(state.log).slice(0, packet.log.length);
    } else return;
    seq = packet.seq;
    return state;
  };
}
