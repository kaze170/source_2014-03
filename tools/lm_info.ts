import { readFileSync } from "fs";
import { loadLuaJitChunk, runLuaJitProto, parseLineMapLua } from "../src/formats/luajit.ts";
// find parseLineMap export
import * as lj from "../src/formats/luajit.ts";
console.log("exports:", Object.keys(lj).filter(k=>/line|Line|map|Map/i.test(k)));
