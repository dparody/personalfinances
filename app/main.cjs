const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  session,
  safeStorage,
} = require("electron");
const path = require("node:path"),
  fs = require("node:fs");
const { store, pack, unpack, write, localCodec } = require("./storage.cjs");
const migration = require("./migration.cjs");
app.setName("Home Finances");
const winRoot =
  process.platform === "win32"
    ? path.join(
        process.env.LOCALAPPDATA,
        ["Home Finances", "MyMoney", "Harbour"].find((x) =>
          fs.existsSync(
            path.join(process.env.LOCALAPPDATA, x, "location.json"),
          ),
        ) || "Home Finances",
      )
    : null;
if (winRoot) {
  const local = path.join(winRoot, "Profile");
  fs.mkdirSync(local, { recursive: true });
  app.setPath("userData", local);
  app.setPath("sessionData", local);
}
app.commandLine.appendSwitch("lang", "en-GB");
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win;
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app
    .whenReady()
    .then(async () => {
      const { check, empty, register, money } = await import("./ui/ledger.js");
      if (
        process.platform === "linux" &&
        app.commandLine.hasSwitch("ozone-platform") &&
        app.commandLine.getSwitchValue("ozone-platform") === "headless"
      )
        safeStorage.setUsePlainTextEncryption(true);
      if (
        process.platform === "win32" &&
        !(await safeStorage.isAsyncEncryptionAvailable())
      )
        throw Error("Windows encryption unavailable.");
      const profile =
        process.platform === "win32" ? winRoot : app.getPath("userData");
      fs.mkdirSync(profile, { recursive: true });
      const settings = path.join(profile, "location.json");
      const defaultPath = path.join(profile, "Home Finances Data");
      let active = null,
        state,
        preferenceTimer,
        ledger,
        dir,
        pending;
      function remember() {
        clearTimeout(preferenceTimer);
        if (!active) return;
        const { width, height } = win.getNormalBounds();
        state.window = { width, height, maximized: win.isMaximized() };
        ledger.remember(state);
      }
      function persistView() {
        try {
          remember();
          return true;
        } catch {
          return false;
        }
      }
      const open = (id) => {
        if (!id)
          return {
            first: true,
            name: "Home Finances",
            dir,
            list: [],
            prepared: migration.available(),
          };
        const result = ledger.open(id);
        migration.enrich(result.db);
        active = state.active = id;
        const remembered = persistView();
        return {
          ...result,
          dir,
          prepared: migration.available(),
          resume: state.views[id],
          remembered,
        };
      };
      const checkLocal = (p) => {
        if (
          !path.isAbsolute(p) ||
          (process.platform === "win32" && !/^[a-zA-Z]:[\\/]/.test(p))
        )
          throw Error("Select a folder on a local drive.");
      };
      const activate = async (target, existing = false) => {
        checkLocal(target);
        const hasKey = fs.existsSync(path.join(target, "harbour.key"));
        if (existing && !hasKey)
          throw Error(
            "Data folder unavailable. Reconnect the drive or select the existing Home Finances Data folder.",
          );
        if (!hasKey && fs.existsSync(target) && fs.readdirSync(target).length)
          throw Error(
            "Choose an empty folder or an existing Home Finances Data folder.",
          );
        const next = store(
          target,
          await localCodec(target, safeStorage),
          check,
        );
        const prefs = next.resume();
        if (prefs.active) next.open(prefs.active);
        if (!existing || target !== dir)
          write(settings, JSON.stringify({ dir: target }));
        clearTimeout(preferenceTimer);
        if (!ledger && prefs.window) {
          const { width, height, maximized } = prefs.window;
          const area = require("electron").screen.getDisplayMatching(
            win.getBounds(),
          ).workArea;
          if (
            area.width >= 1020 &&
            area.height >= 680 &&
            Number.isInteger(width) &&
            Number.isInteger(height)
          ) {
            win.setSize(
              Math.max(1020, Math.min(width, area.width)),
              Math.max(680, Math.min(height, area.height)),
            );
            win.center();
          }
          if (maximized) win.maximize();
        }
        dir = target;
        ledger = next;
        state = prefs;
        active = null;
        pending = null;
        return open(prefs.active);
      };
      const start = async () => {
        if (!fs.existsSync(settings)) return { setup: true, defaultPath };
        try {
          const target = JSON.parse(fs.readFileSync(settings, "utf8")).dir;
          return await activate(target, true);
        } catch (err) {
          return { setup: true, defaultPath, error: err.message };
        }
      };
      const browse = async () => {
        const { canceled, filePaths } = await dialog.showOpenDialog(win, {
          title: "Choose a local folder for Home Finances Data",
          properties: ["openDirectory", "createDirectory"],
        });
        if (canceled) return null;
        const parent = fs.realpathSync.native(filePaths[0]);
        checkLocal(parent);
        const target =
          ["home finances data", "mymoney data", "harbour data"].includes(
            path.basename(parent).toLowerCase(),
          ) || fs.existsSync(path.join(parent, "harbour.key"))
            ? parent
            : path.join(parent, "Home Finances Data");
        if (fs.existsSync(target)) checkLocal(fs.realpathSync.native(target));
        pending = target;
        return {
          path: target,
          existing: fs.existsSync(path.join(target, "harbour.key")),
        };
      };
      const useLocation = async (mode) => {
        if (mode === "retry") return start();
        const target = mode === "default" && !ledger ? defaultPath : pending;
        if (!target) throw Error("Choose a data folder first.");
        if (!active) return activate(target);
        if (active) remember();
        if (target === dir) return open(active);
        if (mode === "open") {
          if (active) ledger.snapshot();
          return activate(target, true);
        }
        if (mode !== "copy") throw Error("Choose how to use this folder.");
        if (fs.existsSync(target) && fs.readdirSync(target).length)
          throw Error(
            "Copy requires an empty destination. Choose another folder.",
          );
        fs.mkdirSync(target, { recursive: true, mode: 0o700 });
        for (const name of fs.readdirSync(dir)) {
          if (
            name === "harbour.key" ||
            name === "workspace.state" ||
            /^([a-f0-9-]{36})\.ledger(\.previous)?$/.test(name)
          ) {
            const src = path.join(dir, name),
              dst = path.join(target, name);
            fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
            if (!fs.readFileSync(src).equals(fs.readFileSync(dst)))
              throw Error(
                "Copy verification failed. The original remains active.",
              );
          }
        }
        for (const name of ledger.snapshots()) {
          const src = path.join(dir, "Backups", name);
          const dst = path.join(target, "Backups", name);
          fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
          fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
          if (!fs.readFileSync(src).equals(fs.readFileSync(dst)))
            throw Error("Backup copy failed verification.");
        }
        return activate(target, true);
      };
      const handlers = {
        load: start,
        report: async ({ mode, kind, from, to }) => {
          if (
            !active ||
            !["category", "statement"].includes(kind) ||
            ![from, to].every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))
          )
            throw Error("Invalid report.");
          if (mode === "print")
            return new Promise((resolve, reject) =>
              win.webContents.print(
                { silent: false, printBackground: true },
                (ok, err) =>
                  ok || /cancel/i.test(err || "")
                    ? resolve(ok)
                    : reject(Error(err || "Printing failed.")),
              ),
            );
          if (mode !== "pdf") throw Error("Unknown report format.");
          const { canceled, filePath } = await dialog.showSaveDialog(win, {
            title: "Save report as PDF",
            defaultPath:
              (kind === "category" ? "Categories" : "Account statement") +
              " " +
              from +
              " to " +
              to +
              ".pdf",
            filters: [{ name: "PDF document", extensions: ["pdf"] }],
          });
          if (canceled) return false;
          checkLocal(filePath);
          if (!/\.pdf$/i.test(filePath)) throw Error("Use a .pdf filename.");
          const pdf = await win.webContents.printToPDF({
            printBackground: true,
            pageSize: "A4",
            preferCSSPageSize: true,
            displayHeaderFooter: true,
            headerTemplate: "<span></span>",
            footerTemplate:
              '<div style="width:100%;font-size:9px;color:#735943;margin:0 14mm;text-align:right">Home Finances &nbsp; · &nbsp; <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
          });
          write(filePath, pdf);
          return true;
        },
        browse,
        useLocation,
        switch: (id) => open(id),
        create: ({ name }) => open(ledger.create(name, empty())),
        remember: ({ id, view, filter, scroll, side }) => {
          if (!active || id !== active || typeof view !== "string") return;
          state.views[active] = { view, filter, scroll, side };
          clearTimeout(preferenceTimer);
          preferenceTimer = setTimeout(persistView, 300);
        },
        save: ({ id, rev, db }) => {
          if (id !== active) throw Error("Instance changed.");
          return ledger.commit(id, rev, db);
        },
        migrate: async (name) => {
          if (!migration.available())
            throw Error(
              "Money reader missing. Extract the entire Home Finances package.",
            );
          const { canceled, filePaths } = await dialog.showOpenDialog(win, {
            title: "Choose a Microsoft Money backup",
            properties: ["openFile"],
            filters: [{ name: "Microsoft Money backup", extensions: ["mbf"] }],
          });
          if (canceled) return null;
          const file = filePaths[0];
          checkLocal(file);
          if (fs.statSync(file).size > 128 * 1024 * 1024)
            throw Error("Choose a Money backup of at most 128 MB.");
          const imported = await migration.recover(fs.readFileSync(file), {
            money,
            check,
            register,
          });
          return open(ledger.create(name, imported));
        },
        snapshots: () => ledger.snapshots(),
        snapshotItems: (name) =>
          ledger.readSnapshot(name).map(({ id, name }) => [id, name]),
        recover: ({ snapshot, id, name }) => {
          const item = ledger.readSnapshot(snapshot).find((x) => x.id === id);
          if (!item) throw Error("Instance missing from backup.");
          return open(ledger.create(name, item.db));
        },
        backup: async ({ password }) => {
          const { canceled, filePath } = await dialog.showSaveDialog(win, {
            defaultPath:
              "Home Finances-" +
              new Date().toISOString().slice(0, 10) +
              ".homefinances",
            filters: [
              {
                name: "Home Finances backup",
                extensions: ["homefinances", "mymoney", "harbour"],
              },
            ],
          });
          if (canceled) return false;
          checkLocal(filePath);
          if (!/\.(homefinances|mymoney|harbour)$/i.test(filePath))
            throw Error("Use the .homefinances extension.");
          write(filePath, pack(ledger.open(active).db, password));
          return true;
        },
        restore: async ({ name, password }) => {
          const { canceled, filePaths } = await dialog.showOpenDialog(win, {
            properties: ["openFile"],
            filters: [
              {
                name: "Home Finances backup",
                extensions: ["homefinances", "mymoney", "harbour"],
              },
            ],
          });
          if (canceled) return null;
          checkLocal(filePaths[0]);
          const data = unpack(fs.readFileSync(filePaths[0]), password);
          return open(ledger.create(name, data));
        },
      };
      win = new BrowserWindow({
        width: 1420,
        height: 910,
        minWidth: 1020,
        minHeight: 680,
        title: "Home Finances",
        backgroundColor: "#f5efe7",
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(__dirname, "preload.cjs"),
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          spellcheck: false,
          devTools: !app.isPackaged,
        },
      });
      let backedUp = false;
      function backupOnClose(event) {
        if (!ledger || !active || backedUp) return;
        persistView();
        try {
          ledger.snapshot();
          backedUp = true;
        } catch (e) {
          const result = dialog.showMessageBoxSync(win, {
            type: "warning",
            title: "Exit backup failed",
            message: "Home Finances could not save the automatic backup.",
            detail:
              e.message +
              "\nCheck the data folder and free disk space, then close Home Finances again.",
            buttons: ["Keep Home Finances open", "Exit without backup"],
            defaultId: 0,
            cancelId: 0,
          });
          if (result === 0) event.preventDefault();
          else backedUp = true;
        }
      }
      win.on("close", backupOnClose);
      app.on("before-quit", backupOnClose);
      if (process.platform === "win32")
        win.on("query-session-end", backupOnClose);
      win.removeMenu();
      session.defaultSession.setPermissionRequestHandler((w, p, cb) =>
        cb(false),
      );
      session.defaultSession.webRequest.onBeforeRequest(
        { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
        (_, cb) => cb({ cancel: true }),
      );
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (e) => e.preventDefault());
      const page = path.join(__dirname, "ui", "index.html");
      ipcMain.handle("mymoney", async (event, k, v) => {
        if (
          event.senderFrame !== win.webContents.mainFrame ||
          !Object.hasOwn(handlers, k)
        )
          return { error: "Invalid request." };
        try {
          return { result: await handlers[k](v) };
        } catch (err) {
          return { error: err.message };
        }
      });
      await win.loadFile(page);
    })
    .catch((err) => {
      dialog.showErrorBox("Home Finances could not start", err.message);
      app.quit();
    });
  app.on("window-all-closed", () => app.quit());
}
