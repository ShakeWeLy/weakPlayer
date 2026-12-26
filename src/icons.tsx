export type IconName =
  | "home"
  | "play"
  | "pause"
  | "stop"
  | "prev"
  | "next"
  | "rewind"
  | "forward"
  | "volume"
  | "mute"
  | "fullscreen"
  | "exitFullscreen"
  | "subtitle"
  | "audio"
  | "sliders"
  | "playlist"
  | "folder"
  | "folderOpen"
  | "folderPlus"
  | "chevronRight"
  | "chevronDown"
  | "search"
  | "refresh"
  | "grid"
  | "list"
  | "heart"
  | "heartFill"
  | "clock"
  | "sparkle"
  | "film"
  | "settings"
  | "back"
  | "camera"
  | "loop"
  | "repeatOne"
  | "shuffle"
  | "rotate"
  | "flipH"
  | "flipV"
  | "info"
  | "check"
  | "checkSquare"
  | "close"
  | "trash"
  | "fileOpen"
  | "stepBack"
  | "stepForward"
  | "layers"
  | "plus"
  | "edit"
  | "arrowUp"
  | "arrowDown"
  | "alert"
  | "calendar"
  | "book"
  | "chart"
  | "star"
  | "starOutline"
  | "thumbUp"
  | "thumbDown"
  | "flame"
  | "monitor"
  | "external"
  | "pin"
  | "bookmark"
  | "download"
  | "upload"
  | "frame"
  | "chapter"
  | "user"
  | "wand"
  | "sidebar";

const PATHS: Record<IconName, string> = {
  home: "M12 3.4 3.5 10.5l1.3 1.5L6.5 10.6V20h4.5v-5.5h2V20h4.5v-9.4l1.7 1.4 1.3-1.5L12 3.4Z",
  play: "M7 5.2v13.6c0 .8.9 1.3 1.5.9l10.6-6.8c.6-.4.6-1.4 0-1.8L8.5 4.3C7.9 3.9 7 4.4 7 5.2Z",
  pause: "M6.5 5h3.5v14H6.5V5Zm7.5 0h3.5v14H14V5Z",
  stop: "M6.5 6.5h11v11h-11v-11Z",
  prev: "M6 5h2v14H6V5Zm3.5 7 9-6.5v13L9.5 12Z",
  next: "M16 5h2v14h-2V5ZM5.5 18.5v-13L14.5 12l-9 6.5Z",
  rewind: "M12 5V2L7 6l5 4V7a5 5 0 1 1-4.9 6H5.07A7 7 0 1 0 12 5Z",
  forward: "M12 5V2l5 4-5 4V7a5 5 0 1 0 4.9 6h2.03A7 7 0 1 1 12 5Z",
  volume: "M4 9.5h3.6L12 5.5v13l-4.4-4H4v-5Zm10.8-.7a4.5 4.5 0 0 1 0 6.4l-1.2-1.2a2.8 2.8 0 0 0 0-4l1.2-1.2Zm2.6-2.5a8 8 0 0 1 0 11.4l-1.2-1.2a6.3 6.3 0 0 0 0-9l1.2-1.2Z",
  mute: "M4 9.5h3.6L12 5.5v13l-4.4-4H4v-5Zm11.3.2 2.2 2.3 2.2-2.3 1.2 1.2-2.2 2.3 2.2 2.3-1.2 1.2-2.2-2.3-2.2 2.3-1.2-1.2 2.2-2.3-2.2-2.3 1.2-1.2Z",
  fullscreen: "M4 9V4h5v2H6v3H4Zm11-5h5v5h-2V6h-3V4ZM6 15v3h3v2H4v-5h2Zm12 3v-3h2v5h-5v-2h3Z",
  exitFullscreen: "M9 4v5H4V7h3V4h2Zm6 0h2v3h3v2h-5V4ZM4 15h5v5H7v-3H4v-2Zm11 0h5v2h-3v3h-2v-5Z",
  subtitle: "M3 6.5C3 5.4 3.9 4.5 5 4.5h14c1.1 0 2 .9 2 2v11c0 1.1-.9 2-2 2H5c-1.1 0-2-.9-2-2v-11Zm2 0v11h14v-11H5Zm2 6.5h4v1.8H7V13Zm5.5 0H17v1.8h-4.5V13ZM7 9.8h2.8v1.8H7V9.8Zm4.2 0H17v1.8h-5.8V9.8Z",
  audio: "M12 3v10.55A4 4 0 1 0 14 17V7h5V3h-7Z",
  sliders: "M4 7h6v2H4V7Zm10 0h6v2h-6V7ZM11 5h2v6h-2V5ZM4 15h10v2H4v-2Zm14 0h2v2h-2v-2Zm-3-2h2v6h-2v-6Z",
  playlist: "M4 6h12v2H4V6Zm0 5h12v2H4v-2Zm0 5h8v2H4v-2Zm11 0 5 3-5 3v-6Z",
  folder: "M3 6.5C3 5.4 3.9 4.5 5 4.5h4.2l2 2H19c1.1 0 2 .9 2 2v9c0 1.1-.9 2-2 2H5c-1.1 0-2-.9-2-2v-11Z",
  folderOpen: "M3 6.5C3 5.4 3.9 4.5 5 4.5h4.2l2 2H19c1.1 0 2 .9 2 2v1.5H5.2L3 18V6.5Zm2.6 5.5H21l-2.2 7.5H3.4L5.6 12Z",
  folderPlus: "M3 6.5C3 5.4 3.9 4.5 5 4.5h4.2l2 2H19c1.1 0 2 .9 2 2v9c0 1.1-.9 2-2 2H5c-1.1 0-2-.9-2-2v-11Zm8 4v2.5H8.5v2H11v2.5h2V15h2.5v-2H13v-2.5h-2Z",
  chevronRight: "M9.3 6.3 15 12l-5.7 5.7-1.4-1.4L12.2 12 7.9 7.7l1.4-1.4Z",
  chevronDown: "M6.3 9.3 12 15l5.7-5.7-1.4-1.4L12 12.2 7.7 7.9 6.3 9.3Z",
  search: "M10.5 4a6.5 6.5 0 1 0 4.03 11.6l4.43 4.44 1.42-1.42-4.44-4.43A6.5 6.5 0 0 0 10.5 4Zm0 2a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z",
  refresh: "M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.75 10h-2.1A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35Z",
  grid: "M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z",
  list: "M4 6h16v2H4V6Zm0 5h16v2H4v-2Zm0 5h16v2H4v-2Z",
  heart: "M12 20.3 4.7 13.4a5 5 0 0 1 7.3-6.8 5 5 0 0 1 7.3 6.8L12 20.3Zm0-2.7 5.9-5.6a3 3 0 1 0-4.4-4.1L12 9.5l-1.5-1.6a3 3 0 1 0-4.4 4.1L12 17.6Z",
  heartFill: "M12 20.3 4.7 13.4a5 5 0 0 1 7.3-6.8 5 5 0 0 1 7.3 6.8L12 20.3Z",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm-.8 2.5h1.8v4.8l3.6 2.1-.9 1.5-4.5-2.7V7.5Z",
  sparkle: "M12 2.5 14.3 9l6.7 2.2-6.7 2.3L12 20.5l-2.3-7L3 11.2 9.7 9 12 2.5Z",
  film: "M4 5h16v14H4V5Zm2 2v2h2V7H6Zm10 0v2h2V7h-2ZM6 11v2h2v-2H6Zm10 0v2h2v-2h-2ZM6 15v2h2v-2H6Zm10 0v2h2v-2h-2Zm-6-8v10h4V7h-4Z",
  settings: "M19.4 13a7.9 7.9 0 0 0 .1-1 7.9 7.9 0 0 0-.1-1l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L14.9 3h-5.8l-.4 2.9a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L4.6 11a7.9 7.9 0 0 0-.1 1c0 .34.04.67.1 1l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1l.4 2.9h5.8l.4-2.9a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5L19.4 13ZM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z",
  back: "M15.4 5.4 8.8 12l6.6 6.6-1.4 1.4-8-8 8-8 1.4 1.4Z",
  camera: "M9 4.5 7.2 6.5H4.5C3.4 6.5 2.5 7.4 2.5 8.5v9c0 1.1.9 2 2 2h15c1.1 0 2-.9 2-2v-9c0-1.1-.9-2-2-2h-2.7L15 4.5H9Zm3 12.2a3.7 3.7 0 1 1 0-7.4 3.7 3.7 0 0 1 0 7.4Z",
  loop: "M7 7h10v3l4-4-4-4v3H5v6h2V7Zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4Z",
  repeatOne: "M7 7h10v3l4-4-4-4v3H5v6h2V7Zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4Zm-4-2V9h-1l-2 1v1.3l1.5-.6V15H13Z",
  shuffle: "M10.6 9.2 5.4 4 4 5.4l5.2 5.2 1.4-1.4ZM14.5 4l2 2-12.5 12.6L5.4 20 18 7.5l2 2V4h-5.5Zm.3 9.4-1.4 1.4 3.1 3.1-2 2H20v-5.5l-2 2-3.2-3.1Z",
  rotate: "M15.5 5.5A7.5 7.5 0 1 1 5.6 15l1.8-1a5.5 5.5 0 1 0 6.5-6.9V10L9.5 6l4.4-4v3.5h1.6Z",
  flipH: "M11 3h2v18h-2V3ZM3 17l6-5-6-5v10Zm18-10-6 5 6 5V7Z",
  flipV: "M3 11h18v2H3v-2Zm14-8-5 6-5-6h10ZM7 21l5-6 5 6H7Z",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm1 13h-2v-5h2v5Zm0-7h-2V7h2v2Z",
  check: "M9.5 16.2 5.3 12l1.4-1.4 2.8 2.8 7.8-7.8 1.4 1.4-9.2 9.2Z",
  checkSquare: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 2v14h14V5H5Zm5.5 10.2-3.3-3.3 1.4-1.4 1.9 1.9 4.9-4.9 1.4 1.4-6.3 6.3Z",
  close: "M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4 6.4 5Z",
  trash: "M6 7h12l-1 13H7L6 7Zm3-3h6l1 2H8l1-2Zm1 6v7h1.6v-7H10Zm2.4 0v7H14v-7h-1.6Z",
  fileOpen: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 2.5L17.5 9H14V5.5Z",
  stepBack: "M6 6h2v12H6V6Zm4 6 8-6v12l-8-6Z",
  stepForward: "M16 6h2v12h-2V6ZM6 18V6l8 6-8 6Z",
  layers: "M12 3 2 8.5 12 14l10-5.5L12 3Zm-8 8.3L2 12.5 12 18l10-5.5-2-1.2-8 4.4-8-4.4Zm0 4L2 16.5 12 22l10-5.5-2-1.2-8 4.4-8-4.4Z",
  plus: "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z",
  edit: "M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25ZM20.7 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83Z",
  arrowUp: "M12 5.5 5.5 12l1.4 1.4 4.1-4.1V19h2V9.3l4.1 4.1 1.4-1.4L12 5.5Z",
  arrowDown: "M12 18.5 18.5 12l-1.4-1.4-4.1 4.1V5h-2v9.7l-4.1-4.1L5.5 12 12 18.5Z",
  alert: "M12 3 2 20h20L12 3Zm1 14h-2v-2h2v2Zm0-4h-2V9h2v4Z",
  calendar: "M6 3h2v2h8V3h2v2h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2V3Zm-1 7v9h14v-9H5Z",
  book: "M5 4h11a3 3 0 0 1 3 3v13H7a2 2 0 0 0-2 2V4Zm2 2v12h10V7a1 1 0 0 0-1-1H7Zm2 3h6v1.8H9V9Zm0 3.5h4.5v1.8H9v-1.8Z",
  chart: "M4 19h16v2H4v-2Zm2-7h3v6H6v-6Zm5-4h3v10h-3V8Zm5-5h3v15h-3V3Z",
  star: "M12 2.8 14.9 8.7l6.5.9-4.7 4.6 1.1 6.5L12 17.6l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.8Z",
  starOutline: "M12 5.4 10.1 9.3l-4.3.6 3.1 3-.7 4.3 3.8-2 3.8 2-.7-4.3 3.1-3-4.3-.6L12 5.4Zm0-2.6 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.6l-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9L12 2.8Z",
  thumbUp: "M2 10h4v11H2V10Zm20 1.3c0-1.1-.9-2-2-2h-5.6l.9-4.2.03-.3c0-.4-.17-.8-.44-1.06L13.8 2.7 7.6 8.9C7.22 9.26 7 9.75 7 10.3V19c0 1.1.9 2 2 2h8.2c.83 0 1.54-.5 1.84-1.22l2.8-6.53c.1-.23.16-.48.16-.75v-1.2Z",
  thumbDown: "M22 14h-4V3h4v11ZM2 12.7c0 1.1.9 2 2 2h5.6l-.9 4.2-.03.3c0 .4.17.8.44 1.06l1.09 1.04 6.2-6.2c.38-.36.6-.85.6-1.4V5c0-1.1-.9-2-2-2H6.8c-.83 0-1.54.5-1.84 1.22L2.16 10.75c-.1.23-.16.48-.16.75v1.2Z",
  flame: "M13.5 2.5c.4 3-1.4 4.8-2.6 6.1-1.3 1.3-2.4 2.6-2.4 4.9A3.5 3.5 0 0 0 12 17a3.5 3.5 0 0 0 3.5-3.5c0-1.4-.7-2.6-1.5-3.6 2.4 1 4.5 3.4 4.5 6.4A6.5 6.5 0 0 1 12 22.8 6.5 6.5 0 0 1 5.5 16.3c0-3.5 2.2-6.2 4.3-8.4 1.5-1.6 3.1-3.1 3.7-5.4Z",
  monitor: "M3 4h8v7H3V4Zm10 0h8v7h-8V4ZM3 13h8v7H3v-7Zm10 0h8v7h-8v-7Zm2 2v3h4v-3h-4ZM5 6v3h4V6H5Zm10 0v3h4V6h-4ZM5 15v3h4v-3H5Z",
  external: "M14 4h6v6h-2V7.4l-7.3 7.3-1.4-1.4L16.6 6H14V4ZM5 5h6v2H7v10h10v-4h2v6H5V5Z",
  pin: "M16 3v2h-1v5l2 2v2h-4v6l-1 1-1-1v-6H7v-2l2-2V5H8V3h8Z",
  bookmark: "M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z",
  download: "M11 3h2v10.2l3.6-3.6 1.4 1.4-6 6-6-6 1.4-1.4 3.6 3.6V3ZM4 19h16v2H4v-2Z",
  upload: "M11 21h2V10.8l3.6 3.6 1.4-1.4-6-6-6 6 1.4 1.4 3.6-3.6V21ZM4 3h16v2H4V3Z",
  frame: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5Zm2 0v14h14V5H5Zm3 3h8v8H8V8Z",
  chapter: "M4 6h10v2H4V6Zm0 5h10v2H4v-2Zm0 5h7v2H4v-2Zm12-9 5 4-5 4V7Z",
  user: "M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v1h16v-1c0-2.8-3.6-5-8-5Z",
  wand: "M3.5 18.6 15.6 6.5l1.9 1.9L5.4 20.5l-1.9-1.9ZM14.5 3l1 2.5L18 6.5l-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1 1-2.5Zm5.5 7 .7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z",
  sidebar: "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5Zm2 0v14h4V5H6Zm6 0v14h6V5h-6Z",
};

export default function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
