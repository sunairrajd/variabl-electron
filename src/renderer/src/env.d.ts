declare module '*.svg' {
  const content: string
  export default content
}

declare module '*.png' {
  const content: string
  export default content
}

declare module '*.jpg' {
  const content: string
  export default content
}

declare module '@shadergradient/react';

declare module '*?raw' {
  const content: string
  export default content
}

declare module '*?url' {
  const src: string
  export default src
}

declare module '*.mp4' {
  const src: string;
  export default src;
}

declare module 'pdfjs-dist/build/pdf.worker.min.mjs' {
  export const WorkerMessageHandler: unknown
}
