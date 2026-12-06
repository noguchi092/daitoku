function scanMP3(b){
  const ascii=(p,s)=>p>=0&&p+s.length<=b.length&&[...s].every((c,i)=>b[p+i]===c.charCodeAt(0));
  const get=(p,n)=>{let v=0;while(n--){v=v*2+((b[p>>3]>>(7-(p&7)))&1);p++;}return v};
  let start=0,end=b.length;
  while(ascii(start,"ID3")){
    if(start+10>end||[6,7,8,9].some(i=>b[start+i]&128))throw Error("ID3タグが破損しています");
    let size=0;for(let i=6;i<10;i++)size=size*128+b[start+i];
    start+=10+size+((b[start+3]===4&&b[start+5]&16)?10:0);
    if(start>end)throw Error("ID3タグが破損しています");
  }
  if(ascii(end-128,"TAG"))end-=128;
  if(ascii(end-32,"APETAGEX")){
    let p=end-32,view=new DataView(b.buffer,b.byteOffset,b.byteLength),size=view.getUint32(p+12,true);
    if(size<32||size>end-start)throw Error("APEタグが破損しています");
    end-=size;if(ascii(end-32,"APETAGEX"))end-=32;
  }
  const gains=[];let min=255,max=0,frames=0,p=start;
  const br1=[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320],br2=[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
  while(p<end){
    if(b[p]===0&&b.subarray(p,end).every(x=>x===0))break;
    if(p+4>end||b[p]!==255||(b[p+1]&224)!==224)throw Error("未対応のMP3構造または破損（位置 "+p+"）");
    let version=(b[p+1]>>3)&3,layer=(b[p+1]>>1)&3,crc=!(b[p+1]&1),br=b[p+2]>>4,sri=(b[p+2]>>2)&3;
    if(version===1||layer!==1||br===0||br===15||sri===3)throw Error("未対応のMP3形式です");
    const m1=version===3,ch=(b[p+3]>>6)===3?1:2,rate=[44100,48000,32000][sri]/(m1?1:version===2?2:4);
    const len=Math.floor((m1?144000:72000)*(m1?br1:br2)[br]/rate)+((b[p+2]>>1)&1);
    const side=p+4+(crc?2:0),sideLen=m1?(ch===1?17:32):(ch===1?9:17);
    if(p+len>end||side+sideLen>p+len)throw Error("MP3フレームが途中で切れています");
    const metadata=frames===0&&(ascii(side+sideLen,"Xing")||ascii(side+sideLen,"Info")||ascii(p+36,"VBRI"));
    if(!metadata){
      if(crc)throw Error("CRC保護付きMP3は安全のため未対応です");
      let pos=side*8+(m1?9+(ch===1?5:3)+4*ch:8+(ch===1?1:2));
      for(let i=0;i<ch*(m1?2:1);i++,pos+=m1?59:63){
        let g=get(pos+21,8);
        if(g!==0&&get(pos,12)>0){gains.push(pos+21);min=Math.min(min,g);max=Math.max(max,g);}
      }
    }
    frames++;p+=len;
  }
  if(frames<2||!gains.length)throw Error("調整可能なMP3音声がありません");
  return {gains,min,max,frames};
}

function patchMP3(b,scan,steps){
  if(!Number.isInteger(steps)||steps<1-scan.min||steps>255-scan.max)throw Error("安全な音量変更範囲を超えています");
  for(const p of scan.gains){
    let g=0;for(let i=0;i<8;i++)g=g*2+((b[(p+i)>>3]>>(7-((p+i)&7)))&1);
    g+=steps;
    for(let i=0;i<8;i++){let idx=(p+i)>>3,mask=1<<(7-((p+i)&7));b[idx]=(b[idx]&~mask)|((g&(128>>i))?mask:0);}
  }
  return b;
}

function measureAudio(a){
  if(a.sampleRate!==48000||a.numberOfChannels>2)throw Error("48kHz解析に対応するブラウザが必要です");
  const hop=4800,n=Math.ceil(a.length/hop),bins=new Float64Array(n);let peak=0;
  for(let ch=0;ch<a.numberOfChannels;ch++){
    const s=a.getChannelData(ch);let x1=0,x2=0,y1=0,y2=0,z1=0,z2=0,w1=0,w2=0;
    for(let i=0;i<s.length;i++){
      const x=s[i];peak=Math.max(peak,Math.abs(x));
      const y=1.53512485958697*x-2.69169618940638*x1+1.19839281085285*x2+1.69065929318241*y1-0.73248077421585*y2;
      x2=x1;x1=x;y2=y1;y1=y;
      const w=y-2*z1+z2+1.99004745483398*w1-0.99007225036621*w2;
      z2=z1;z1=y;w2=w1;w1=w;bins[Math.floor(i/hop)]+=w*w;
    }
  }
  const blocks=[];for(let i=0;i+4<=Math.floor(a.length/hop);i++)blocks.push((bins[i]+bins[i+1]+bins[i+2]+bins[i+3])/(4*hop));
  if(!blocks.length)blocks.push(bins.reduce((s,x)=>s+x,0)/a.length);
  const l=e=>-0.691+10*Math.log10(e);
  const avg=xs=>xs.reduce((s,x)=>s+x,0)/xs.length;
  const absolute=blocks.filter(e=>l(e)>=-70);
  if(!absolute.length||peak===0)throw Error("無音または音量が小さすぎます");
  const relative=l(avg(absolute))-10;
  return {lufs:l(avg(absolute.filter(e=>l(e)>=relative))),peak:20*Math.log10(peak)};
}

function planGain(a,scan,target){
  const unit=20*Math.log10(2)/4;
  const ideal=Math.round((target-a.lufs)/unit);
  const peakLimit=Math.floor((-2-a.peak)/unit);
  const steps=Math.max(1-scan.min,Math.min(255-scan.max,ideal,peakLimit));
  if(steps>peakLimit)throw Error("音割れ防止に必要な減衰を適用できません");
  return {steps,db:steps*unit,limited:steps!==ideal};
}

function crc32(b){let c=0xffffffff;for(const v of b){c^=v;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0}

function zipStore(entries){
  const enc=new TextEncoder(),parts=[],central=[];let offset=0,cs=0;
  if(entries.length>65535)throw Error("ZIPのファイル数上限を超えました");
  for(const e of entries){
    const name=enc.encode(e.name),size=e.data.length,crc=crc32(e.data);
    if(offset+size+name.length+30>=0xffffffff||name.length>65535)throw Error("ZIPが4GBの上限を超えました");
    const h=new Uint8Array(30+name.length),v=new DataView(h.buffer);
    v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint16(12,33,true);v.setUint32(14,crc,true);v.setUint32(18,size,true);v.setUint32(22,size,true);v.setUint16(26,name.length,true);h.set(name,30);
    const c=new Uint8Array(46+name.length),w=new DataView(c.buffer);
    w.setUint32(0,0x02014b50,true);w.setUint16(4,20,true);w.setUint16(6,20,true);w.setUint16(8,0x800,true);w.setUint16(14,33,true);w.setUint32(16,crc,true);w.setUint32(20,size,true);w.setUint32(24,size,true);w.setUint16(28,name.length,true);w.setUint32(42,offset,true);c.set(name,46);
    parts.push(h,e.data);central.push(c);offset+=h.length+size;cs+=c.length;
  }
  if(offset+cs+22>=0xffffffff)throw Error("ZIPが4GBの上限を超えました");
  const tail=new Uint8Array(22),t=new DataView(tail.buffer);t.setUint32(0,0x06054b50,true);t.setUint16(8,entries.length,true);t.setUint16(10,entries.length,true);t.setUint32(12,cs,true);t.setUint32(16,offset,true);
  return new Blob([...parts,...central,tail],{type:"application/zip"});
}
