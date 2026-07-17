function Screen(ctx) {
  const controller = ctx.createWebViewController("panthera_echo_call_webview_v3");
  controller.addJavascriptInterface("PantheraBridge", {
    consumeIncoming: async function() {
      try {
        const path = `${ToolPkg.getConfigDir("com.operit.panthera_echo")}/incoming.json`;
        const result = await Tools.Files.read({ path: path, environment: "android" });
        const incoming = JSON.parse(String(result && result.content || "{}"));
        if (!incoming.pending) return JSON.stringify({ pending: false });
        await Tools.Files.write(path, JSON.stringify({ pending: false, consumedAt: Date.now() }), false, "android");
        return JSON.stringify({ pending: true, reason: String(incoming.reason || "Panthera Echo 来电") });
      } catch (error) {
        return JSON.stringify({ pending: false });
      }
    },
    getRelayConfig: async function() {
      try {
        const configPath = `${ToolPkg.getConfigDir("com.operit.panthera_echo")}/client.json`;
        const result = await Tools.Files.read({ path: configPath, environment: "android" });
        const config = JSON.parse(String(result && result.content || "{}"));
        if (!config.url || !config.token) throw new Error("missing Relay client configuration");
        return JSON.stringify({ ok: true, url: String(config.url), token: String(config.token) });
      } catch (error) {
        return JSON.stringify({ ok: false, error: String(error && error.message || error) });
      }
    },
    getVoiceProfiles: async function() {
      try {
        const configPath = `${ToolPkg.getConfigDir("com.operit.panthera_echo")}/client.json`;
        const result = await Tools.Files.read({ path: configPath, environment: "android" });
        const config = JSON.parse(String(result && result.content || "{}"));
        if (!config.url || !config.token) throw new Error("missing Relay client configuration");
        const response = await Tools.Net.http({ url: String(config.url).replace(/\/$/, "") + "/v1/profiles", method: "GET", headers: { Authorization: "Bearer " + String(config.token) }, responseType: "text" });
        const data = JSON.parse(String(response && (response.content || response.body) || "{}"));
        const profiles = (data.profiles || []).filter(function(p) { return p && p.id; }).map(function(p) { return { id: String(p.id), name: String(p.name || p.displayName || p.voiceName || p.id), provider: String(p.provider || "unknown") }; });
        const prefPath = `${ToolPkg.getConfigDir("com.operit.panthera_echo")}/voice_profile.json`;
        let selectedProfileId = "";
        try { const pref = await Tools.Files.read({ path: prefPath, environment: "android" }); selectedProfileId = String(JSON.parse(String(pref && pref.content || "{}")).profileId || ""); } catch (_) {}
        return JSON.stringify({ ok: true, profiles: profiles, selectedProfileId: selectedProfileId });
      } catch (error) { return JSON.stringify({ ok: false, error: String(error && error.message || error) }); }
    },
    saveVoiceProfile: function(raw) {
      let profileId = "";
      try {
        const value = JSON.parse(String(raw || "{}"));
        profileId = String(value.profileId || "").trim();
        if (!profileId) throw new Error("missing profile id");
      } catch (error) { return JSON.stringify({ ok: false, error: String(error && error.message || error) }); }
      (async function() {
        const path = `${ToolPkg.getConfigDir("com.operit.panthera_echo")}/voice_profile.json`;
        try { await Tools.Files.write(path, JSON.stringify({ profileId: profileId, updatedAt: Date.now() }), false, "android"); } catch (_) {}
      })();
      return JSON.stringify({ ok: true, profileId: profileId });
    },
    askAi: function(raw) {
      const requestId = `ai-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      let text = "";
      try {
        const request = JSON.parse(String(raw || "{}"));
        text = String(request.text || "").trim();
        if (!text) throw new Error("empty message");
      } catch (error) {
        return JSON.stringify({ accepted: false, error: String(error && error.message || error) });
      }
      (async function() {
        let payload;
        try {
          const result = await Tools.Chat.sendMessageStreaming(text, undefined, undefined, undefined, {
            persist_turn: true,
            notify_reply: false,
            onIntermediateResult: function() {}
          });
          payload = { ok: true, text: String(result.aiResponse || "") };
        } catch (error) {
          payload = { ok: false, error: String(error && error.message || error) };
        }
        const script = `window.PantheraEcho&&window.PantheraEcho.receiveAi(${JSON.stringify(requestId)},${JSON.stringify(payload)})`;
        await controller.evaluateJavascript(script);
      })();
      return JSON.stringify({ accepted: true, requestId: requestId });
    }
  });
  return ctx.UI.WebView({
    fillMaxSize: true,
    controller: controller,
    url: "file:///sdcard/Download/Operit/PantheraEchoToolPkg/ui/call/call.html?v=3",
    javaScriptEnabled: true,
    domStorageEnabled: true,
    mediaPlaybackRequiresUserGesture: false,
    allowFileAccess: true,
    allowContentAccess: true,
    allowFileAccessFromFileURLs: true,
    allowUniversalAccessFromFileURLs: true,
    cacheMode: "noCache"
  });
}
exports.default = Screen;