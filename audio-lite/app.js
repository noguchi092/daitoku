"use strict";
const $=id=>document.getElementById(id), items=[];
let busy=false,stop=false,previewURL=null,ctx=null;
const fmt=v=>Number.isFinite(v)?v.toFixed(1):"—";
const pause=()=>new Promise(r=>setTimeout(r,0));
function closePreview(){ $("player").pause();$("player").removeAttribute("src");$("player").load();if(previewURL)URL.revokeObjectURL(previewURL);previewURL=null;$("preview").hidden=true; }
function message(s){$("status").textContent=s}
function controls(){for(const id of ["add","addFolder","clear","target"])$(id).disabled=busy;$("drop").setAttribute("aria-disabled",String(busy));$("run").disabled=busy||!items.length;$("cancel").disabled=!busy;$("zip").disabled=busy||!items.some(x=>x.out);$("count").textContent=items.length+"曲 / "+(items.reduce((s,x)=>s+x.file.size,0)/1048576).toFixed(1)+" MB";}
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000)}
function preview(item,after){closePreview();previewURL=URL.createObjectURL(after?new Blob([item.out],{type:"audio/mpeg"}):item.file);$("player").src=previewURL;$("previewName").textContent=(after?"調整後：":"調整前：")+item.file.name;$("preview").hidden=false;$("player").play().catch(()=>{})}
function render(){const body=$("rows");body.replaceChildren();$("results").hidden=!items.length;for(const item of items){const tr=document.createElement("tr");for(const val of [item.file.name,fmt(item.before?.lufs),fmt(item.after?.lufs),item.gain==null?"—":(item.gain>0?"+":"")+fmt(item.gain),item.status||"未処理"]){const td=document.createElement("td");td.textContent=val;tr.append(td)}tr.children[4].className=item.out?(item.limited?"warn":"good"):item.error?"error":"";const td=document.createElement("td");const btn=(label,fn,disabled=false)=>{const b=document.createElement("button");b.textContent=label;b.disabled=disabled;b.onclick=fn;td.append(b)};btn("前",()=>preview(item,false),busy);btn("後",()=>preview(item,true),busy||!item.out);btn("保存",()=>download(new Blob([item.out],{type:"audio/mpeg"}),item.file.name),busy||!item.out);btn("削除",()=>{closePreview();items.splice(items.indexOf(item),1);render()},busy);tr.append(td);body.append(tr)}controls()}
function addFiles(files){if(busy)return;let rejected=0;for(const f of files){if(!/\.mp3$/i.test(f.name)){rejected++;continue}if(items.some(x=>x.file.name===f.name&&x.file.size===f.size&&x.file.lastModified===f.lastModified&&(x.file.webkitRelativePath||"")===(f.webkitRelativePath||"")))continue;items.push({file:f})}render();message(items.length+"曲を選択しました。"+(rejected?" MP3以外の"+rejected+"件を除外しました。":""))}
for(const [id,input] of [["add","files"],["addFolder","folder"]])$(id).onclick=()=>$(input).click();
for(const id of ["files","folder"])$(id).onchange=e=>{addFiles(e.target.files);e.target.value=""};
$("drop").onclick=()=>{if(!busy)$("files").click()};
$("drop").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();if(!busy)$("files").click()}};
for(const type of ["dragenter","dragover"])$("drop").addEventListener(type,e=>{e.preventDefault();if(!busy)$("drop").classList.add("drag")});
for(const type of ["dragleave","drop"])$("drop").addEventListener(type,e=>{e.preventDefault();$("drop").classList.remove("drag");if(type==="drop")addFiles(e.dataTransfer.files)});
$("clear").onclick=()=>{closePreview();items.length=0;render();message("MP3を選択してください。")};
$("target").onchange=()=>{closePreview();for(const x of items){delete x.out;delete x.after;delete x.gain;delete x.limited;delete x.error;x.status="未処理"}render();message("目標音量を変更しました。もう一度調整してください。")};
$("cancel").onclick=()=>{stop=true;message("現在の曲の処理後に中止します。")};
async function decode(b){if(!ctx){const C=window.AudioContext||window.webkitAudioContext;if(!C)throw Error("このブラウザは音声解析に対応していません");ctx=new C({sampleRate:48000})}const a=await ctx.decodeAudioData(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));return measureAudio(a)}
$("run").onclick=async()=>{if(busy||!items.length)return;busy=true;stop=false;closePreview();for(const x of items){delete x.out;delete x.after;delete x.gain;delete x.error;delete x.limited;x.status="待機中"}render();const target=Number($("target").value),p=$("progress");p.hidden=false;p.max=items.length;p.value=0;let done=0;
try{for(const x of items){if(stop)break;x.status="解析中";message((done+1)+" / "+items.length+"曲を処理中： "+x.file.name);render();await pause();try{
if(x.file.size>100*1048576)throw Error("100MBを超えるファイルは未対応です");
const original=new Uint8Array(await x.file.arrayBuffer()),scan=scanMP3(original);x.before=await decode(original);const plan=planGain(x.before,scan,target);let steps=plan.steps,output,after;
for(let retry=0;retry<4;retry++){output=patchMP3(original.slice(),scan,steps);after=steps===0?x.before:await decode(output);if(after.peak<=-1.0)break;steps--;if(steps<1-scan.min)throw Error("安全な音量まで下げられません");}
if(after.peak>-1.0)throw Error("安全なピークを確認できません");
const unit=20*Math.log10(2)/4;if(Math.abs(after.lufs-x.before.lufs-steps*unit)>1.5)throw Error("調整後の音量を検証できません");
x.out=output;x.after=after;x.gain=steps*unit;x.limited=plan.limited||steps!==plan.steps;x.status=x.limited?"安全範囲に調整":"完了";
}catch(e){x.error=true;x.status=e.message||"処理できませんでした"}done++;p.value=done;render();await pause()}}
finally{if(stop)for(const x of items)if(x.status==="待機中")x.status="未処理（中止）";busy=false;render();message((stop?"中止しました。":"処理が終了しました。")+" 保存可能 "+items.filter(x=>x.out).length+"曲 / エラー "+items.filter(x=>x.error).length+"曲");if(ctx){ctx.close().catch(()=>{});ctx=null}}};
$("zip").onclick=async()=>{if(busy)return;busy=true;controls();message("ZIPを作成中…");await pause();try{const names=new Set(),entries=[];for(const x of items.filter(x=>x.out)){let name=x.file.name.replace(/[\\/:*?"<>|]/g,"_"),stem=name.replace(/\.mp3$/i,""),i=2;while(names.has(name.toLowerCase()))name=stem+" ("+i+++").mp3";names.add(name.toLowerCase());entries.push({name,data:x.out})}download(zipStore(entries),"音量ライト_調整済みMP3.zip");message(entries.length+"曲のZIPを作成しました。")}catch(e){message("ZIPの作成に失敗しました："+e.message)}finally{busy=false;render()}};
render();
