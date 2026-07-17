"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerToolPkg = registerToolPkg;
function registerToolPkg() {
  ToolPkg.registerUiRoute({
    id: "panthera_echo_call_v4",
    runtime: "compose_dsl",
    screen: "ui/call/index.ui.js",
    title: { zh: "Panthera Echo", en: "Panthera Echo" }
  });
  ToolPkg.registerNavigationEntry({
    id: "panthera_echo_sidebar",
    route: "toolpkg:com.operit.panthera_echo:ui:panthera_echo_call_v4",
    surface: "main_sidebar_plugins",
    title: { zh: "Panthera Echo", en: "Panthera Echo" },
    icon: "phone_in_talk",
    order: 12
  });
  return true;
}
