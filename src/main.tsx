import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { accounts } from "./meta/accounts";
import "./styles.css";

// 在恢复房间、处理第一份快照前完成旧存档迁移。
Promise.all([accounts.A.refresh(), accounts.B.refresh()]).then(() => {
  createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
});
