import type {Review} from '../app/review';

export function ReviewStrip({data,change,accept,reject,locked}:{data:Review;change:(v:Review)=>void;accept:()=>void;reject:()=>void;locked:boolean}){
  const reason=String(data.summary.fallbackReason||'');
  return <div className="review-strip">
    <strong>{reason?'降级候选':data.blind?'盲比预览':'候选预览'}</strong>
    <button aria-pressed={data.original} onClick={()=>change({...data,original:true})}>原稿</button>
    {data.variants.map((v,i)=><button key={i} aria-pressed={!data.original&&data.selected===i}
      onClick={()=>change({...data,selected:i,original:false})}>
      {data.blind?(data.revealed?v.name:String.fromCharCode(65+i)):'候选稿'} · {v.actions.length}
    </button>)}
    {data.blind&&<button onClick={()=>change({...data,everRevealed:true,revealed:!data.revealed})}>{data.revealed?'隐藏名称':'揭晓'}</button>}
    <span title={reason}>{reason||'仅预览　·　未写入轨道或设备'}</span>
    <button onClick={reject}>舍弃</button>
    <button className="apply" disabled={locked||data.original} onClick={accept}>{reason?'确认采用降级稿':'采用此稿'}</button>
  </div>;
}

