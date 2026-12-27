export interface MediaRoot {
  id: number;
  name: string;
  path: string;
  enabled: boolean;
  available: boolean;
  createdAt: number;
  groupLabel: string;
}

export interface VideoItem {
  path: string;
  rootId: number;
  relDir: string;
  virtualRootId: number | null;
  virtualDir: string | null;
  filename: string;
  title: string;
  customTitle: string | null;
  ext: string;
  fileSize: number;
  modifiedAt: number;
  duration: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string;
  fps: number;
  thumbPath: string | null;
  probed: boolean;
  broken: boolean;
  position: number;
  completed: boolean;
  lastPlayedAt: number | null;
  playCount: number;
  favorite: boolean;
  watchLater: boolean;
  subtitleCount: number;
  addedAt: number;
  preferredSid: string | null;
  preferredSecondarySid: string | null;
  preferredAid: string | null;
  preferredSubDelay: number;
}

export interface Playlist {
  id: number;
  name: string;
  createdAt: number;
  itemPaths: string[];
}

export interface WatchSession {
  id: number;
  videoPath: string;
  videoTitle: string;
  category: string;
  watchDate: string; // "YYYY-MM-DD"
  startedAt: number;
  endedAt: number;
  watchedSeconds: number;
  startPos: number;
  endPos: number;
  videoDuration: number;
  completed: boolean;
  isRewatch: boolean;
  isManual: boolean;
  sessionRating: number | null;
  note: string;
}

export interface VideoBookmark {
  id: number;
  videoPath: string;
  timePos: number;
  label: string;
  createdAt: number;
}

export interface Chapter {
  title: string;
  time: number;
}

export interface VideoReview {
  videoPath: string;
  rating: number | null;
  shortReview: string;
  fullReview: string;
  favoriteScenes: string;
  quotes: string;
  feelings: string;
  recommended: boolean | null;
  tags: string;
  updatedAt: number;
}

export interface VideoMetadata {
  videoPath: string;
  number: string;
  title: string | null;
  originTitle: string | null;
  coverPath: string | null;
  posterPath: string | null;
  coverUrl: string | null;
  plot: string | null;
  actors: string[];
  actorsPhoto: Record<string, string>;
  director: string | null;
  studio: string | null;
  publisher: string | null;
  series: string | null;
  genres: string[];
  runtime: number | null;
  releaseDate: string | null;
  score: number | null;
  previewPics: string[];
  previewVideo: string | null;
  magnet: string | null;
  source: string | null;
  uncensored: boolean;
  url: string | null;
  fieldSources: Record<string, string>;
  scrapedAt: number;
}

export interface SeriesCatalogItem {
  seriesName: string;
  number: string;
  title: string | null;
  coverPath: string | null;
  coverUrl: string | null;
  releaseDate: string | null;
  actors: string[];
  studio: string | null;
  plot: string | null;
  genres: string[];
  previewPics: string[];
  previewVideo: string | null;
  magnet: string | null;
  url: string | null;
  source: string | null;
  detailLoaded: boolean;
  fetchedAt: number;
}

export interface ScraperHealthInfo {
  ok: boolean;
  version: string;
  sites: string[];
  python: string;
  projectDir: string;
}

export interface ScrapeItemLog {
  videoPath: string;
  label: string;
  status: "saved" | "missed" | "failed" | string;
  number: string | null;
  detail: string;
}

export type ScrapeBatchMode = "missing" | "incomplete" | "merge_refresh" | "overwrite";

export interface ScrapeProgress {
  running: boolean;
  finished: boolean;
  cancelled: boolean;
  mode: ScrapeBatchMode | string;
  total: number;
  done: number;
  saved: number;
  missed: number;
  failed: number;
  currentLabel: string;
  logs: ScrapeItemLog[];
}

export interface ScreenshotItem {
  path: string;
  filename: string;
  fileSize: number;
  modifiedAt: number;
  videoPath: string | null;
  videoTitle: string | null;
  videoTime: number | null;
}

export const WATCH_LATER_PLAYLIST = "稍后再看";

export interface VirtualFolder {
  rootId: number;
  relDir: string;
  createdAt: number;
}

export interface LibrarySnapshot {
  roots: MediaRoot[];
  videos: VideoItem[];
  playlists: Playlist[];
  virtualFolders: VirtualFolder[];
}

export interface ScanProgress {
  scanning: boolean;
  rootName: string;
  doneRoots: number;
  totalRoots: number;
  foundVideos: number;
  added: number;
  removed: number;
}

export interface MediaTrack {
  id: number;
  trackType: "video" | "audio" | "sub" | string;
  title: string;
  lang: string;
  codec: string;
  channels: number;
  external: boolean;
  externalFilename: string | null;
  selected: boolean;
}

export interface PlaybackInfo {
  videoCodec: string;
  audioCodec: string;
  width: number;
  height: number;
  fps: number;
  hwdecCurrent: string;
}

export interface PlayerStatus {
  path: string | null;
  timePos: number;
  duration: number;
  paused: boolean;
  buffering: boolean;
  eofReached: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  sid: string;
  secondarySid: string;
  aid: string;
  subDelay: number;
  subScale: number;
  subPos: number;
  subFont: string;
  subColor: string;
  subBorderSize: number;
  subBackAlpha: number;
  subCodepage: string;
  subAssOverride: boolean;
  audioDelay: number;
  abLoopA: number | null;
  abLoopB: number | null;
  aspect: string;
  fillMode: "fit" | "stretch" | "crop" | string;
  rotate: number;
  hflip: boolean;
  vflip: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  gamma: number;
  hwdec: string;
  tracks: MediaTrack[];
  chapters: Chapter[];
  info: PlaybackInfo;
}

export type PlayMode = "order" | "loop-list" | "loop-one" | "shuffle";
export type ThemeMode = "system" | "light" | "dark";

export interface AppConfig {
  volume: number;
  defaultSpeed: number;
  hwdec: boolean;
  seekStep: number;
  playMode: PlayMode;
  endAction: "next" | "stop" | "loop";
  autoNext: boolean;
  autoResume: boolean;
  autoLoadSubs: boolean;
  defaultSubLang: string;
  defaultAudioLang: string;
  defaultAspect: string;
  subFont: string;
  subScale: number;
  subColor: string;
  subBorderSize: number;
  subBackAlpha: number;
  subPos: number;
  subCodepage: string;
  subAssOverride: boolean;
  includeSubfolders: boolean;
  viewMode: "grid" | "list";
  theme: ThemeMode;
  excludedFolders: string[];
  libmpvPath: string | null;
  ffmpegPath: string | null;
  screenshotDir: string | null;
  scraperPythonPath: string | null;
  scraperProjectDir: string | null;
  scraperProxy: string | null;
  scraperSites: string[];
  scraperJavdbCookie: string | null;
  scraperApplyTitle: boolean;
  scraperApplyCover: boolean;
  hoverPreview: boolean;
}

export interface EnvironmentInfo {
  version: string;
  libmpvPath: string | null;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  appDataDir: string;
  thumbsDir: string;
  defaultScreenshotDir: string;
  scraperSidecarPath: string | null;
  scraperProjectDir: string | null;
  scraperPythonPath: string | null;
}

export interface DiagnosticLogEntry {
  id: number;
  timestamp: number;
  level: "error" | "warn" | "info" | string;
  source: string;
  message: string;
}

export interface DiagnosticLogsPayload {
  entries: DiagnosticLogEntry[];
  logFile: string | null;
}

export interface CacheStats {
  fileCount: number;
  totalBytes: number;
}

export type NavTarget =
  | { kind: "home" }
  | { kind: "all" }
  | { kind: "continue" }
  | { kind: "recent" }
  | { kind: "recentAdded" }
  | { kind: "favorites" }
  | { kind: "actors" }
  | { kind: "actor"; name: string }
  | { kind: "studio"; name: string }
  | { kind: "series"; name: string }
  | { kind: "diary" }
  | { kind: "calendar" }
  | { kind: "stats" }
  | { kind: "screenshots" }
  | { kind: "wall" }
  | { kind: "playlist"; playlistId: number }
  | { kind: "folder"; rootId: number; relDir: string };

export type SortKey = "title" | "playCount" | "addedAt" | "modifiedAt" | "duration" | "fileSize" | "lastPlayedAt" | "rating";

export interface SortState {
  key: SortKey;
  asc: boolean;
}

export interface FolderTreeNode {
  name: string;
  relDir: string;
  rootId: number;
  directCount: number;
  totalCount: number;
  children: FolderTreeNode[];
}
