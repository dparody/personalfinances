const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("mymoney", {
  call: (key, arg) => ipcRenderer.invoke("mymoney", key, arg),
});
