import { readFileSync, writeFileSync } from "fs";
import { KomArchive } from "../src/formats/kom.ts";
const komPath = process.argv[2]!, name = process.argv[3]!, out = process.argv[4]!;
const kom = new KomArchive(new Uint8Array(readFileSync(komPath)));
const entry = kom.entries.find((e) => e.name === name || e.name.endsWith("/" + name));
if (!entry) { console.log("NOT FOUND", name); console.log(kom.entries.filter(e=>/Enum/i.test(e.name)).map(e=>e.name).slice(0,20)); process.exit(1); }
const data = kom.extract(entry.name);
writeFileSync(out, data);
console.log("OK", entry.name, data.length, "bytes →", out);
