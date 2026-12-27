/**
 * The program that puts a restored backup in the place of an app's data, run by `node -e`: here, or
 * in a one-off container on the app's volume. The backup is copied beside the database first, and the
 * database that was there is moved to a name of its own; a failure before the new one is in place moves
 * it back. Uploads are added to those there, and one that would be written over with other content is
 * kept too.
 *
 * What it says, a line each, is what is known to have happened: KEPT and KEPT_UPLOADS that there was
 * something to keep, UNTOUCHED that it failed with the data as it was. Without UNTOUCHED a failure may
 * have come after the change.
 */
export const KEPT = "kept";
export const KEPT_UPLOADS = "kept-uploads";
export const UNTOUCHED = "untouched";

export interface Replace {
  /** The app's data folder, with db/ and uploads/ in it. */
  data: string;
  /** The backup's folder, with app.db and maybe uploads/. */
  from: string;
  /** What the kept copies' names end in. */
  kept: string;
  /** The user and group the files are given to. */
  owner?: number;
}

export function replaceProgram(options: Replace): string {
  return `const fs=require("fs"),path=require("path"),o=${JSON.stringify(options)};
const say=(line)=>fs.writeSync(1,line+"\\n");
const live=path.join(o.data,"db","app.db"),next=live+".restoring",aside=live+"."+o.kept;
const from=path.join(o.from,"uploads"),uploads=path.join(o.data,"uploads"),old=uploads+"."+o.kept;
const there=(p)=>fs.lstatSync(p,{throwIfNoEntry:false});
const moved=[];let placed=false;
try{
  fs.mkdirSync(path.dirname(live),{recursive:true});
  fs.rmSync(next,{force:true});
  fs.copyFileSync(path.join(o.from,"app.db"),next);
  if(there(from))for(const file of fs.readdirSync(from,{recursive:true})){
    const now=path.join(uploads,file),then=path.join(from,file);
    if(!there(now)?.isFile()||!there(then).isFile()||fs.readFileSync(now).equals(fs.readFileSync(then)))continue;
    fs.mkdirSync(path.dirname(path.join(old,file)),{recursive:true});
    fs.copyFileSync(now,path.join(old,file));
  }
  for(const end of ["","-wal","-shm"])if(there(live+end)){fs.renameSync(live+end,aside+end);moved.push(end)}
  fs.renameSync(next,live);
  placed=true;
  if(moved.length)say("${KEPT}");
  if(there(old))say("${KEPT_UPLOADS}");
  if(there(from))fs.cpSync(from,uploads,{recursive:true});
  if(o.owner!==undefined){
    const own=(p)=>{fs.lchownSync(p,o.owner,o.owner);if(there(p).isDirectory())for(const e of fs.readdirSync(p))own(path.join(p,e))};
    own(o.data);
  }
}catch(error){
  if(!placed){
    for(const end of moved.reverse())fs.renameSync(aside+end,live+end);
    say("${UNTOUCHED}");
    fs.rmSync(old,{recursive:true,force:true});
    if(there(next)?.isFile())fs.rmSync(next);
  }
  fs.writeSync(2,String(error&&error.message||error)+"\\n");
  process.exit(1);
}`;
}
