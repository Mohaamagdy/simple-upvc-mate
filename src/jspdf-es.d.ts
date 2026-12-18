// jspdf's package exports only "node" and "browser" builds, so the Cloudflare
// server build can't resolve "jspdf". The PDF code runs in the browser only, so
// it imports the browser build file directly; this gives it jspdf's types.
declare module "jspdf/dist/jspdf.es.min.js" {
  export * from "jspdf";
}
