(() => {
  const pending = new Map();
  let seq = 0;

  window.addEventListener("message", (event) => {
    const msg = event.data || {};
    if (msg.type === "harsha:theme") {
      document.documentElement.classList.toggle("dark", msg.theme === "dark");
    }
    if (msg.type === "harsha:fetch:res" && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.ok) resolve(msg.data);
      else reject(new Error(msg.error || "Request failed"));
    }
  });

  function harshaFetch(path, options = {}) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      window.parent.postMessage(
        {
          type: "harsha:fetch",
          id,
          path,
          method: options.method || "GET",
          body: options.body,
        },
        "*",
      );
    });
  }

  const outputEl = document.getElementById("output");
  const refreshBtn = document.getElementById("refresh-btn");

  async function loadInfo() {
    outputEl.textContent = "Loading...";
    try {
      const data = await harshaFetch("/info");
      outputEl.textContent = JSON.stringify(data, null, 2);
    } catch (err) {
      outputEl.textContent = `Error: ${err.message}`;
    }
  }

  refreshBtn.addEventListener("click", () => {
    void loadInfo();
  });

  void loadInfo();
})();
