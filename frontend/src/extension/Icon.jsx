const paths = {
  hub: <><path d="m12 12-6-7m6 7 7-6m-7 6-7 6m7-6 6 7" /><circle cx="12" cy="12" r="3" /><circle cx="5" cy="4" r="2" /><circle cx="20" cy="5" r="2" /><circle cx="4" cy="19" r="2" /><circle cx="19" cy="20" r="2" /></>,
  inbox: <><path d="M4 4h16l2 12v4H2v-4L4 4Z" /><path d="M2 16h6l2 3h4l2-3h6" /></>,
  paper: <><path d="M14 2H5v20h14V7l-5-5Z" /><path d="M14 2v6h5M8 12h8M8 16h6" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>,
  github: <><path d="M9 19c-4 1-4-2-6-2m12 5v-4c0-1 .1-1.5-.5-2 3-.3 6-1.5 6-6a5 5 0 0 0-1.4-3.5c.2-1 .2-2-.1-3.5-1.3-.1-2.8.5-4 1.5a14 14 0 0 0-6 0C7.8 3.5 6.3 2.9 5 3c-.3 1.5-.3 2.5-.1 3.5A5 5 0 0 0 3.5 10c0 4.5 3 5.7 6 6-.6.5-.5 1-.5 2v4" /></>,
  settings: <><path d="m9 3-1 3-3 1-2 3 2 2-1 3 2 3 3-1 2 3h4l1-3 3-1 2-3-2-2 1-3-2-3-3 1-2-3H9Z" /><circle cx="12" cy="12" r="3" /></>,
  arrow: <><path d="M5 12h14m-5-5 5 5-5 5" /></>,
  external: <><path d="M14 3h7v7m0-7L10 14M10 3H3v18h18v-7" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  warning: <><path d="m12 3 10 18H2L12 3Z" /><path d="M12 9v5m0 3v.1" /></>,
  back: <path d="M19 12H5m5-5-5 5 5 5" />,
  refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6 7a7 7 0 0 1 12-2l2 3M4 16l2 3a7 7 0 0 0 12-2" /></>,
}

export default function Icon({ name, className = '' }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={`h-4 w-4 shrink-0 ${className}`}>{paths[name] || paths.paper}</svg>
}
