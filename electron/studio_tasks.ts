type Fetcher=(route:string,data:Record<string,unknown>)=>Promise<any>;
type Notice=(progress:number,label:string)=>void;
export class TaskSession {
  private cancelled=false;
  constructor(private request:Fetcher,private notify:Notice){}
  cancel(){this.cancelled=true;}
  check(){if(this.cancelled)throw new Error('已取消任务');}
  async run(payload:Record<string,unknown>,index=0,total=1,label=''){
    this.check();
    const {id}=await this.request('/api/studio/start',payload);
    let cancelling=false;
    for(;;){
      const action=this.cancelled&&!cancelling?'cancel':'poll';
      if(action==='cancel')cancelling=true;
      const job=await this.request('/api/studio/'+action,{id});
      this.notify((index+job.progress)/total,label+(cancelling?'正在停止':job.label));
      if(job.state==='error')throw new Error(job.label);
      if(job.state==='cancelled')throw new Error('已取消任务');
      if(job.state==='done'){
        this.check();return job.result;
      }
      await new Promise(resolve=>setTimeout(resolve,230));
    }
  }
}

