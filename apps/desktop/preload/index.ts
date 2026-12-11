// Sandboxed preload: the only bridge between the renderer and the main process.
// Expose narrow, purpose-built functions only — never ipcRenderer itself.
import { contextBridge, ipcRenderer } from "electron";
import { IPC, type KitroomApi } from "../shared/api";

/** Adds a main → renderer listener and returns a function that removes it. */
function subscribe<A extends unknown[]>(channel: string, fn: (...args: A) => void): () => void {
  const listener = (_event: unknown, ...args: unknown[]) => fn(...(args as A));
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: KitroomApi = {
  getInfo: () => ipcRenderer.invoke(IPC.getInfo),
  getOverview: (project) => ipcRenderer.invoke(IPC.getOverview, project),
  pickProject: () => ipcRenderer.invoke(IPC.pickProject),
  onOverviewChanged: (callback) => {
    const listener = (_event: unknown, overview: Parameters<typeof callback>[0]) => callback(overview);
    ipcRenderer.on(IPC.overviewChanged, listener);
    return () => {
      ipcRenderer.removeListener(IPC.overviewChanged, listener);
    };
  },
  listAgents: () => ipcRenderer.invoke(IPC.listAgents),
  importAgents: () => ipcRenderer.invoke(IPC.importAgents),
  saveAgent: (agent, previousName) => ipcRenderer.invoke(IPC.saveAgent, agent, previousName),
  deleteAgent: (name) => ipcRenderer.invoke(IPC.deleteAgent, name),
  listSkills: () => ipcRenderer.invoke(IPC.listSkills),
  importSkills: () => ipcRenderer.invoke(IPC.importSkills),
  saveSkill: (skill, previousName) => ipcRenderer.invoke(IPC.saveSkill, skill, previousName),
  deleteSkill: (name) => ipcRenderer.invoke(IPC.deleteSkill, name),
  listCommands: () => ipcRenderer.invoke(IPC.listCommands),
  moveCommand: (tool, name, removeOriginal) => ipcRenderer.invoke(IPC.moveCommand, tool, name, removeOriginal),
  getRule: () => ipcRenderer.invoke(IPC.getRule),
  saveRule: (rule) => ipcRenderer.invoke(IPC.saveRule, rule),
  importRule: () => ipcRenderer.invoke(IPC.importRule),
  unmanageRule: () => ipcRenderer.invoke(IPC.unmanageRule),
  listMcp: () => ipcRenderer.invoke(IPC.listMcp),
  saveMcp: (server, previousName) => ipcRenderer.invoke(IPC.saveMcp, server, previousName),
  deleteMcp: (name) => ipcRenderer.invoke(IPC.deleteMcp, name),
  importMcp: () => ipcRenderer.invoke(IPC.importMcp),
  unmanageMcp: () => ipcRenderer.invoke(IPC.unmanageMcp),
  checkMcp: () => ipcRenderer.invoke(IPC.checkMcp),
  moveMcpSecrets: (name: string) => ipcRenderer.invoke(IPC.moveMcpSecrets, name),
  codexLoss: () => ipcRenderer.invoke(IPC.codexLoss),
  importConflicts: () => ipcRenderer.invoke(IPC.importConflicts),
  resolveImportConflict: (kind, name, tool) => ipcRenderer.invoke(IPC.resolveImportConflict, kind, name, tool),
  parityReport: () => ipcRenderer.invoke(IPC.parityReport),
  readUsage: (days) => ipcRenderer.invoke(IPC.readUsage, days),
  listProfiles: () => ipcRenderer.invoke(IPC.listProfiles),
  saveProfile: (name, id) => ipcRenderer.invoke(IPC.saveProfile, name, id),
  switchProfile: (id, previousName) => ipcRenderer.invoke(IPC.switchProfile, id, previousName),
  deleteProfile: (id) => ipcRenderer.invoke(IPC.deleteProfile, id),
  matchParity: (kind, name) => ipcRenderer.invoke(IPC.matchParity, kind, name),
  bundleCandidates: () => ipcRenderer.invoke(IPC.bundleCandidates),
  exportBundle: (items, meta) => ipcRenderer.invoke(IPC.exportBundle, items, meta),
  openBundle: () => ipcRenderer.invoke(IPC.openBundle),
  planBundle: (id, choices) => ipcRenderer.invoke(IPC.planBundle, id, choices),
  importBundle: (id, choices, secrets, token) => ipcRenderer.invoke(IPC.importBundle, id, choices, secrets, token),
  standardInfo: () => ipcRenderer.invoke(IPC.standardInfo),
  openStandard: () => ipcRenderer.invoke(IPC.openStandard),
  openStandardFromGit: (source) => ipcRenderer.invoke(IPC.openStandardFromGit, source),
  checkStandardUpdate: () => ipcRenderer.invoke(IPC.checkStandardUpdate),
  proposeStandard: (items) => ipcRenderer.invoke(IPC.proposeStandard, items),
  standardReport: () => ipcRenderer.invoke(IPC.standardReport),
  standardOrigins: () => ipcRenderer.invoke(IPC.standardOrigins),
  clearStandard: () => ipcRenderer.invoke(IPC.clearStandard),
  getPermissions: () => ipcRenderer.invoke(IPC.getPermissions),
  savePermissions: (permissions) => ipcRenderer.invoke(IPC.savePermissions, permissions),
  importPermissions: () => ipcRenderer.invoke(IPC.importPermissions),
  unmanagePermissions: () => ipcRenderer.invoke(IPC.unmanagePermissions),
  getHooks: () => ipcRenderer.invoke(IPC.getHooks),
  saveHooks: (hooks) => ipcRenderer.invoke(IPC.saveHooks, hooks),
  importHooks: () => ipcRenderer.invoke(IPC.importHooks),
  unmanageHooks: () => ipcRenderer.invoke(IPC.unmanageHooks),
  getClaudeGeneral: () => ipcRenderer.invoke(IPC.getClaudeGeneral),
  saveClaudeGeneral: (settings) => ipcRenderer.invoke(IPC.saveClaudeGeneral, settings),
  importClaudeGeneral: () => ipcRenderer.invoke(IPC.importClaudeGeneral),
  unmanageClaudeGeneral: () => ipcRenderer.invoke(IPC.unmanageClaudeGeneral),
  getCodexGeneral: () => ipcRenderer.invoke(IPC.getCodexGeneral),
  saveCodexGeneral: (settings) => ipcRenderer.invoke(IPC.saveCodexGeneral, settings),
  importCodexGeneral: () => ipcRenderer.invoke(IPC.importCodexGeneral),
  unmanageCodexGeneral: () => ipcRenderer.invoke(IPC.unmanageCodexGeneral),
  getOutputStyles: () => ipcRenderer.invoke(IPC.getOutputStyles),
  saveOutputStyle: (style, previousId) => ipcRenderer.invoke(IPC.saveOutputStyle, style, previousId),
  deleteOutputStyle: (id) => ipcRenderer.invoke(IPC.deleteOutputStyle, id),
  importOutputStyles: () => ipcRenderer.invoke(IPC.importOutputStyles),
  unmanageOutputStyles: () => ipcRenderer.invoke(IPC.unmanageOutputStyles),
  getKeybindings: () => ipcRenderer.invoke(IPC.getKeybindings),
  saveKeybindings: (bindings) => ipcRenderer.invoke(IPC.saveKeybindings, bindings),
  importKeybindings: () => ipcRenderer.invoke(IPC.importKeybindings),
  unmanageKeybindings: () => ipcRenderer.invoke(IPC.unmanageKeybindings),
  getDrift: () => ipcRenderer.invoke(IPC.getDrift),
  adoptDrift: (path) => ipcRenderer.invoke(IPC.adoptDrift, path),
  previewApply: () => ipcRenderer.invoke(IPC.previewApply),
  apply: (previewId) => ipcRenderer.invoke(IPC.apply, previewId),
  undo: (applyId) => ipcRenderer.invoke(IPC.undo, applyId),
  history: () => ipcRenderer.invoke(IPC.history),
  applyDetail: (id) => ipcRenderer.invoke(IPC.applyDetail, id),
  restoreTo: (id) => ipcRenderer.invoke(IPC.restoreTo, id),
  setWriteScope: (scope) => ipcRenderer.invoke(IPC.setWriteScope, scope),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  saveSettings: (settings) => ipcRenderer.invoke(IPC.saveSettings, settings),
  checkForUpdate: () => ipcRenderer.invoke(IPC.checkForUpdate),
  termSpawn: (target, cols, rows) => ipcRenderer.invoke(IPC.termSpawn, target, cols, rows),
  termWrite: (id, data) => ipcRenderer.send(IPC.termWrite, id, data),
  termResize: (id, cols, rows) => ipcRenderer.send(IPC.termResize, id, cols, rows),
  termKill: (id) => ipcRenderer.send(IPC.termKill, id),
  onTermData: (callback) => subscribe(IPC.termData, (id: number, data: string) => callback(id, data)),
  onTermExit: (callback) => subscribe(IPC.termExit, (id: number, code: number) => callback(id, code)),
  openExternal: (url) => ipcRenderer.send(IPC.openExternal, url),
  clipboardRead: () => ipcRenderer.invoke(IPC.clipboardRead),
  clipboardWrite: (text) => ipcRenderer.send(IPC.clipboardWrite, text),
  notifyReady: (error) => ipcRenderer.send(IPC.rendererReady, typeof error === "string" ? error : undefined),
};

contextBridge.exposeInMainWorld("kitroom", api);
