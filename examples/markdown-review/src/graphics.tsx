const paths = {
  mark: 'm4 16 4 4 13-13-4-4z M5 17l-3 4h5 M14 6l4 4 M12 21h9',
  send: 'M12 20V4m-7 7 7-7 7 7',
  tick: 'M12 3a9 9 0 1 0 .01 0M8 12l3 3 5-6',
  file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z M14 3v6h6 M8 13h8 M8 17h5',
  stars: 'M10 4Q11 12 18 13Q11 14 10 22Q9 14 2 13Q9 12 10 4Z M18 2v6 M15 5h6',
  reset: 'M3 11a9 9 0 1 1 2 7 M3 5v6h6',
  check: 'm5 12 5 5 9-10',
  cross: 'm6 6 12 12 M6 18 18 6',
  next: 'M4 12h16 M13 5l7 7-7 7',
  grammar: 'M3 15 8 3l5 12M5 11h6m1 7 3 3 6-8',
  expand: 'M4 5h16M4 10h12M4 15h6m6-1v8m-4-4h8',
  source: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  panel: 'M4 3h16q2 0 2 2v14q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM15 3v18',
  lock: 'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1 M8 10V7a4 4 0 0 1 8 0v3',
  edit: 'm4 16 13-13 4 4-13 13-5 1z M14 6l4 4',
}

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}

export function BrandMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 36 36" width="34" height="34" fill="none">
      <rect width="36" height="36" rx="10" fill="#116957" />
      <path d="M9 10h16M9 17h9M9 24h4m5-2 3.5 3.5L28 17" stroke="white" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
