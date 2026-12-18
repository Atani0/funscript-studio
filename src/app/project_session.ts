import { axes } from '../core/axis_manager';
import type { AxisName, AxisScripts, FunscriptAction } from '../core/types';

export const sameCurve = (a:FunscriptAction[],b:FunscriptAction[]) =>
  a===b || (a.length===b.length && a.every(({at,pos,easing},i)=>at===b[i].at && pos===b[i].pos && easing===b[i].easing));

/** Capture a completion guard before each await. A repeated open of the same path is a new session too. */
export class ProjectSession {
  private epoch=0;
  private revision=0;
  private tickets=new Map<string,number>();
  get id(){return this.epoch;}
  open(){
    this.epoch++;
    this.revision=0;
    this.tickets.clear();
    return this.begin('open');
  }
  edited(){this.revision++;}
  begin(kind:string){
    const id=this.epoch, rev=this.revision, serial=(this.tickets.get(kind)??0)+1;
    this.tickets.set(kind,serial);
    const current=()=>id===this.epoch && serial===this.tickets.get(kind);
    return {current, unchanged:()=>current() && rev===this.revision};
  }
}

export type Snapshot = {scripts:AxisScripts; axis:AxisName};
export class ProjectHistory {
  private past:Snapshot[]=[];
  private future:Snapshot[]=[];
  get canUndo(){return !!this.past.length;}
  get canRedo(){return !!this.future.length;}
  clear(){this.past=[];this.future=[];}
  commit(before:Snapshot,next:AxisScripts) {
    if(axes.every(a=>before.scripts[a]===next[a] ||
      (sameCurve(before.scripts[a].actions,next[a].actions) && before.scripts[a].inverted===next[a].inverted &&
      before.scripts[a].range===next[a].range && before.scripts[a].metadata===next[a].metadata)))return false;
    this.past.push(before);
    if(this.past.length>80)this.past.shift();
    this.future=[];
    return true;
  }
  navigate(current:Snapshot,redo:boolean) {
    const source=redo?this.future:this.past;
    const other=redo?this.past:this.future;
    const snapshot=source.pop();
    if(snapshot)other.push({...current,axis:snapshot.axis});
    return snapshot;
  }
}
