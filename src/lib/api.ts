// Typed wrappers of every Tauri command. Interfaces mirror the Rust structs (snake_case).
import { invoke } from '@tauri-apps/api/core';

export type PageKind = 'page' | 'database';
export type PropKind = 'text' | 'number' | 'select' | 'multi_select' | 'status' | 'date' | 'checkbox' | 'person' | 'url';
export type Hue = 'gray' | 'blue' | 'green' | 'amber' | 'red' | 'purple' | 'pink' | 'teal' | 'signal';

export interface SelectOption {
  name: string;
  color: Hue;
}
export interface PropDef {
  id: string;
  name: string;
  kind: PropKind;
  options: SelectOption[];
}
export type PropValue = string | number | boolean | string[] | null;

export interface DbFilter {
  prop: string;
  op: 'contains' | 'not_contains' | 'is' | 'is_not' | 'empty' | 'not_empty' | 'eq' | 'neq' | 'gt' | 'lt' | 'before' | 'after' | 'checked' | 'unchecked';
  value?: string;
}

export interface DbView {
  layout?: 'table' | 'board' | 'list' | 'calendar';
  group_by?: string;
  sort?: { prop: string; desc: boolean } | null;
  filters?: DbFilter[];
  hidden?: string[];
  /** Column id → total shown under the table. */
  calcs?: Record<string, string>;
  /** The date column the calendar uses. */
  date_prop?: string;
  /** Rows per page in table and list layouts (0 = all). */
  page_size?: number;
  /** Table: grid tracks kept in place on horizontal scroll (1 = Name, 2 = Name and the next
   * shown column, ...). */
  freeze_cols?: number;
  /** Table: rows of the current page kept under the header on vertical scroll. */
  freeze_rows?: number;
  /** Column widths in px by column id ('title' for Name). */
  widths?: Record<string, number>;
}

export interface Page {
  id: string;
  parent: string | null;
  kind: PageKind;
  title: string;
  icon: string | null;
  body: string;
  props: Record<string, PropValue>;
  schema: PropDef[];
  view: DbView | null;
  order: number;
  favorite: boolean;
  tags: string[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  rev: number;
  device: string;
}

export interface PageSummary {
  id: string;
  parent: string | null;
  kind: PageKind;
  title: string;
  icon: string | null;
  order: number;
  favorite: boolean;
  updated_at: string;
  created_at: string;
  deleted_at: string | null;
  children: number;
  tags: string[];
}

export interface CsvPreview {
  headers: string[];
  kinds: PropKind[];
  sample: string[][];
  total: number;
  delimiter: string;
}

export interface TagCount {
  name: string;
  pages: number;
  /** Files (attachments) with the tag. */
  files: number;
}

export interface PageView {
  page: Page;
  path: PageSummary[];
  rows: Page[];
  database: Page | null;
}

export type VersionReason = { kind: 'session' } | { kind: 'before_agent'; agent: string } | { kind: 'before_restore' };

/** One saved version of a page; `parent` is the version it grew from. */
export interface VersionMeta {
  id: number;
  parent: number | null;
  /** When the page reached this state. */
  at: string;
  saved_at: string;
  reason: VersionReason;
  title: string;
  chars: number;
}

export interface HistoryView {
  versions: VersionMeta[];
  /** The version the current state grew from. */
  head: number | null;
  current_at: string;
}

export interface DiffLine {
  op: '=' | '-' | '+' | '…';
  text: string;
}

export interface Compare {
  titles: [string, string];
  lines: DiffLine[];
}

/** Backlinks and sub-pages: fetched after the page, so its text shows first. */
export interface PageLinks {
  backlinks: PageSummary[];
  children: PageSummary[];
}

export interface Hit {
  page: PageSummary;
  snippet: string;
  score: number;
  /** The attachment whose text matched, when the match is inside a file. */
  file?: { id: string; name: string };
}

export interface Task {
  page: string;
  page_title: string;
  line: number | null;
  text: string;
  done: boolean;
  due: string | null;
  priority: 'high' | 'medium' | 'low' | null;
  tags: string[];
  date_prop: string | null;
}

export interface VaultInfo {
  id: string;
  name: string;
  dir: string;
  created_at: string;
  device: string;
  pages: number;
  attachments: number;
  disk_bytes: number;
  warnings: string[];
}

export interface Workspace {
  path: string;
  name: string;
  last_opened: string | null;
  exists: boolean;
}

export interface AssetInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
  page: string | null;
  tags: string[];
  /** The title of that page (null without a page). */
  page_title: string | null;
  /** That page is in the trash: the file shows again once the page is restored. */
  page_in_trash: boolean;
  created_at: string;
  /** When it was moved to the trash. */
  deleted_at: string | null;
  /** The visible pages that link to it (an image shown or a file link). */
  used_on: string[];
  /** The file's text was read for search. */
  has_text: boolean;
  /** Names the current bytes; text read from them is stored against it. */
  blob: string;
}

export interface AddedAsset {
  id: string;
  name: string;
  mime: string;
}

export interface AuditEntry {
  at: string;
  op: string;
  target: string | null;
  by: string | null;
}

export type RemoteConfig = { kind: 'folder'; path: string } | { kind: 'server'; url: string; token: string };
export type RemoteView = { kind: 'folder'; path: string } | { kind: 'server'; url: string };

export interface ExportReport {
  dir: string;
  pages: number;
  databases: number;
  files: number;
  /** Ids of attachments whose bytes could not be read. */
  failed: string[];
}

export interface BackupFile {
  path: string;
  /** When it was made (RFC 3339, UTC). */
  at: string;
  bytes: number;
}

export interface BackupReport {
  file: BackupFile;
  objects: number;
  blobs: number;
  /** Records already damaged in the vault, copied as they are. */
  damaged: number;
}

export interface BackupConfig {
  /** Folder for automatic daily backups; null = off. */
  dir: string | null;
  keep: number;
}

export interface BackupStatus {
  config: BackupConfig;
  backups: BackupFile[];
}

export interface SyncReport {
  pulled: number;
  pushed: number;
  /** Blobs of files deleted for good, removed here or on the remote. */
  deleted: number;
  conflicts: number;
  skipped: string[];
  at: string;
}

export interface SyncStatus {
  config: RemoteView | null;
  running: boolean;
  last: SyncReport | null;
  error: string | null;
}

export interface AppSettings {
  auto_lock_minutes: number;
  sync_minutes: number;
  mcp_enabled: boolean;
  mcp_port: number;
  /** Closing the window hides it in the tray; agents keep working. */
  keep_in_tray: boolean;
  /** Lock the vault when Windows locks. */
  lock_with_windows: boolean;
  /** The in-app agent's backend. */
  agent_backend: AgentBackend;
  /** Claude Code's model; empty: the CLI's default. */
  claude_model: string;
  ollama_url: string;
  ollama_model: string;
}

export type AgentBackend = 'claude_code' | 'ollama';

export interface AgentStatus {
  backend: AgentBackend;
  /** Where `claude` was found, if anywhere. */
  claude: string | null;
  /** Ollama's models, or null when it does not answer. */
  ollama: string[] | null;
}

/** A page a tool changed. `created`: Undo moves it to the trash. */
export interface AgentPageRef {
  id: string;
  title: string;
  created: boolean;
}

/** The `agent` event: one step of an answer. */
export type AgentEvent =
  | { kind: 'text'; text: string }
  | { kind: 'tool'; id: string; name: string; input: Record<string, unknown> }
  | { kind: 'tool_done'; id: string; ok: boolean; write: boolean; page: AgentPageRef | null }
  | { kind: 'done'; error: string | null };

export interface BackgroundState {
  /** "Unlock with Windows" can be offered on this system. */
  supported: boolean;
  /** The open vault's key is stored under Windows. */
  unlock_with_windows: boolean;
  start_at_login: boolean;
  /** The tray icon is there, so a closed window can come back. */
  tray: boolean;
}

export interface TokenInfo {
  id: string;
  name: string;
  scope: { root: string | null; write: boolean };
  created_at: string;
  last_used: string | null;
}

export interface McpInfo {
  enabled: boolean;
  port: number;
  url: string;
  error: string | null;
}

export interface PagePatch {
  title?: string;
  icon?: string | null;
  body?: string;
  props?: Record<string, PropValue>;
  schema?: PropDef[];
  view?: DbView;
  favorite?: boolean;
  tags?: string[];
}

export type Change =
  | { op: 'create_page'; parent: string | null; kind?: PageKind; title?: string; icon?: string | null; body?: string; props?: Record<string, PropValue>; schema?: PropDef[] }
  | { op: 'update_page'; id: string; patch: PagePatch }
  | { op: 'move_page'; id: string; parent: string | null; order: number }
  | { op: 'duplicate_page'; id: string }
  | { op: 'trash_page'; id: string }
  | { op: 'restore_page'; id: string }
  | { op: 'purge_page'; id: string }
  | { op: 'restore_version'; page: string; version: number }
  | { op: 'restore_database'; database: string; at: string }
  | { op: 'restore_asset_version'; asset: string; blob: string }
  | { op: 'trash_asset'; asset: string }
  | { op: 'set_asset_tags'; asset: string; tags: string[] }
  | { op: 'restore_asset'; asset: string }
  | { op: 'purge_asset'; asset: string }
  | { op: 'set_task'; page: string; line: number; done: boolean; text?: string }
  | { op: 'set_task_due'; page: string; line: number; due: string | null; text?: string }
  | { op: 'update_rows'; database: string; rows: Record<string, Record<string, PropValue>> }
  | { op: 'rename_tag'; from: string; to: string }
  | { op: 'remove_tag'; name: string };

export const api = {
  lockState: () => invoke<{ unlocked: boolean; info: VaultInfo | null }>('lock_state'),
  workspaces: () => invoke<Workspace[]>('workspaces_list'),
  forgetWorkspace: (path: string) => invoke<void>('workspace_forget', { path }),
  defaultVaultDir: (name: string) => invoke<string>('default_vault_dir', { name }),
  create: (path: string, name: string, passphrase: string, example: boolean) => invoke<{ info: VaultInfo; recovery_key: string }>('vault_create', { path, name, passphrase, example }),
  seedExample: () => invoke<string>('examples_seed'),
  unlock: (path: string, secret: string, recovery: boolean) => invoke<VaultInfo>('vault_unlock', { path, secret, recovery }),
  lock: () => invoke<void>('vault_lock'),
  info: () => invoke<VaultInfo>('vault_info'),
  changePassphrase: (current: string, next: string) => invoke<void>('vault_change_passphrase', { current, new: next }),
  clone: (path: string, config: RemoteConfig, vaultId: string | null, passphrase: string) => invoke<VaultInfo>('vault_clone', { path, config, vaultId, passphrase }),
  serverVaults: (url: string, token: string) => invoke<{ id: string; name: string }[]>('server_vaults', { url, token }),

  tree: () => invoke<PageSummary[]>('tree'),
  page: (id: string) => invoke<PageView>('page_get', { id }),
  links: (id: string) => invoke<PageLinks>('page_links', { id }),
  history: (page: string) => invoke<HistoryView>('history_list', { page }),
  /** `to` null compares with the page as it is now. */
  historyDiff: (page: string, from: number, to: number | null) => invoke<Compare>('history_diff', { page, from, to }),
  search: (q: string, limit = 30) => invoke<Hit[]>('search', { q, limit }),
  /** Search with filters: pages, or tasks for `is:task` / `due:` queries; `error` for a bad query. */
  searchQuery: (q: string, limit = 30) => invoke<{ pages: Hit[]; tasks: { task: Task; score: number }[]; error: string | null }>('search_query', { q, limit }),
  recent: (limit = 12) => invoke<PageSummary[]>('recent', { limit }),
  trash: () => invoke<PageSummary[]>('trash'),
  tags: () => invoke<TagCount[]>('tags_list'),
  csvPreview: (path: string) => invoke<CsvPreview>('csv_preview', { path }),
  csvImportNew: (path: string, parent: string | null, title: string, nameColumn: number, kinds: PropKind[]) => invoke<{ id: string; rows: number }>('csv_import_new', { path, parent, title, nameColumn, kinds }),
  csvImportInto: (path: string, database: string, mapping: (string | null)[]) => invoke<{ rows: number }>('csv_import_into', { path, database, mapping }),
  pagesWithTags: (tags: string[]) => invoke<PageSummary[]>('pages_with_tags', { tags }),
  pagesBrief: (ids: string[]) => invoke<PageSummary[]>('pages_brief', { ids }),
  tasks: () => invoke<Task[]>('tasks'),
  openTaskCount: () => invoke<number>('tasks_open_count'),
  apply: (change: Change) => invoke<{ id?: string; purged?: number } | null>('apply', { change }),
  audit: (limit = 50) => invoke<AuditEntry[]>('audit_list', { limit }),

  addAssetPaths: (page: string, paths: string[]) => invoke<AddedAsset[]>('assets_add_paths', { page, paths }),
  addAssetBytes: async (page: string, file: File) =>
    invoke<AddedAsset>('asset_add_bytes', new Uint8Array(await file.arrayBuffer()), {
      headers: { 'x-name': encodeURIComponent(file.name || 'pasted'), 'x-mime': file.type, 'x-page': page },
    }),
  assets: (page: string | null) => invoke<AssetInfo[]>('assets_list', { page }),
  /** Every file (Files screen), or with `trashed` the files in the trash. */
  files: (trashed: boolean) => invoke<AssetInfo[]>('files_list', { trashed }),
  saveAsset: (id: string, path: string) => invoke<void>('asset_save', { id, path }),
  /** Export the whole vault as Markdown, CSV and files into a new folder inside `parent`. */
  exportVault: (parent: string) => invoke<ExportReport>('vault_export', { parent }),
  backupStatus: () => invoke<BackupStatus>('backup_status'),
  setBackupConfig: (config: BackupConfig) => invoke<void>('backup_set_config', { config }),
  /** Back up into `dir`, or into the automatic folder when `dir` is null. */
  backupNow: (dir: string | null) => invoke<BackupReport>('backup_now', { dir }),
  /** Unpack a backup file into a new folder inside `parent`; the vault joins the list. */
  restoreBackup: (file: string, parent: string) => invoke<{ path: string; name: string }>('backup_restore', { file, parent }),
  /** Decrypted bytes of an attachment, in memory. */
  assetBytes: (id: string) => invoke<ArrayBuffer>('asset_bytes', { id }),
  /** Store the text read from an attachment, for search. */
  setAssetText: (id: string, blob: string, text: string) => invoke<void>('asset_set_text', { id, blob, text }),
  /** PDFs whose text was never read. */
  assetsWithoutText: () => invoke<{ id: string; blob: string }[]>('assets_without_text'),
  /** Replace an attachment's bytes; the old bytes stay as a version. */
  updateAssetBytes: (id: string, bytes: Uint8Array) => invoke<void>('asset_update_bytes', bytes, { headers: { 'x-asset': id } }),
  assetVersions: (id: string) => invoke<{ current_at: string; versions: { blob: string; size: number; at: string }[] }>('asset_versions', { id }),

  syncStatus: () => invoke<SyncStatus>('sync_status'),
  syncConfigure: (config: RemoteConfig | null) => invoke<void>('sync_configure', { config }),
  syncNow: () => invoke<SyncReport>('sync_now'),

  settings: () => invoke<AppSettings>('settings_get'),
  agentStatus: () => invoke<AgentStatus>('agent_status'),
  /** Send a message to the agent; the answer comes as `agent` events. */
  agentSend: (text: string, page: string | null) => invoke<void>('agent_send', { text, page }),
  agentStop: () => invoke<void>('agent_stop'),
  agentReset: () => invoke<void>('agent_reset'),
  setSettings: (settings: AppSettings) => invoke<void>('settings_set', { settings }),
  touch: () => invoke<void>('touch'),

  mcpInfo: () => invoke<McpInfo>('mcp_info'),
  backgroundState: () => invoke<BackgroundState>('background_state'),
  setUnlockWithWindows: (enabled: boolean) => invoke<void>('unlock_with_windows_set', { enabled }),
  setStartAtLogin: (enabled: boolean) => invoke<void>('start_at_login_set', { enabled }),
  windowsUnlockPaths: () => invoke<string[]>('windows_unlock_paths'),
  unlockWithWindows: (path: string) => invoke<VaultInfo>('vault_unlock_windows', { path }),
  tokens: () => invoke<TokenInfo[]>('tokens_list'),
  createToken: (name: string, root: string | null, write: boolean) => invoke<{ info: TokenInfo; secret: string }>('token_create', { name, root, write }),
  revokeToken: (id: string) => invoke<void>('token_revoke', { id }),
};

/** URL of a decrypted attachment, served from memory by the `quire://` protocol. */
export function assetUrl(id: string) {
  return navigator.userAgent.includes('Windows') ? `http://quire.localhost/asset/${id}` : `quire://localhost/asset/${id}`;
}

/** Read the text of new PDFs for search, in the background (pdf.js loads on first use). */
export function indexPdfText() {
  void import('@/components/pdf/pdf-text').then((m) => m.indexPdfText()).catch(() => {});
}
