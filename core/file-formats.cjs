'use strict';
const {inflateRawSync,crc32}=require('node:zlib');
const packages={
  '.odt':['mimetype','content.xml','META-INF/manifest.xml'],
  '.hwpx':['Contents/content.hpf','Contents/section0.xml'],
  '.docx':['[Content_Types].xml','word/document.xml'],
  '.xlsx':['[Content_Types].xml','xl/workbook.xml'],
  '.pptx':['[Content_Types].xml','ppt/presentation.xml']
};
// Inspect ZIP headers, and verify ODT identity by reading bounded package members.
function odtPart(name,compressed,method,size,checksum){
  if(!size||size>12*1024*1024||![0,8].includes(method))return false;
  let part;
  try{part=method===0?compressed:inflateRawSync(compressed,{maxOutputLength:size});}
  catch{return false;}
  if(part.length!==size||(crc32&&crc32(part)!==checksum))return false;
  const mime='application/vnd.oasis.opendocument.text';
  if(name==='mimetype')return part.equals(Buffer.from(mime));
  if(name==='META-INF/manifest.xml')return part.includes(mime);
  return part.includes('document-content')&&part.includes('office:text');
}
function packageMatches(data,required){
  if(data.length<22||data.readUInt32LE(0)!==0x04034b50)return false;
  const end=data.lastIndexOf(Buffer.from('504b0506','hex'));
  if(end<0||end+22>data.length||end+22+data.readUInt16LE(end+20)!==data.length||
     data.readUInt32LE(end+4)!==0)return false;
  const count=data.readUInt16LE(end+10),start=data.readUInt32LE(end+16);
  if(start+data.readUInt32LE(end+12)!==end||data.readUInt16LE(end+8)!==count)return false;
  const needed=new Set(required);
  let at=start;
  for(let i=0;i<count;i++){
    if(at+46>end||data.readUInt32LE(at)!==0x02014b50)return false;
    const length=data.readUInt16LE(at+28),local=data.readUInt32LE(at+42);
    const next=at+46+length+data.readUInt16LE(at+30)+data.readUInt16LE(at+32);
    if(next>end||local+30>start||data.readUInt32LE(local)!==0x04034b50)return false;
    const name=data.subarray(at+46,at+46+length);
    if(data.readUInt16LE(local+26)!==length||!name.equals(data.subarray(local+30,local+30+length))||
       local+30+length+data.readUInt16LE(local+28)+data.readUInt32LE(at+20)>start)return false;
    const member=name.toString('utf8'),size=data.readUInt32LE(at+24);
    if(required===packages['.odt']){
      if(/^[/\\]|\\|(^|\/)\.\.(\/|$)/.test(member)||data.readUInt16LE(at+8)&1)return false;
      if(required.includes(member)){
        const pos=local+30+length+data.readUInt16LE(local+28),method=data.readUInt16LE(at+10);
        if(!needed.has(member)||data.readUInt16LE(local+8)!==method||
           !odtPart(member,data.subarray(pos,pos+data.readUInt32LE(at+20)),method,size,data.readUInt32LE(at+16)))return false;
      }
    }
    if(size>0)needed.delete(member);
    at=next;
  }
  return at===end&&!needed.size;
}
function matches(data,ext){
  if(ext==='.pdf'){
    const tail=data.subarray(-4096).toString('latin1');
    const offset=Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail)?.[1]);
    return /^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(data.subarray(0,10).toString('latin1'))&&
      Number.isSafeInteger(offset)&&offset>=9&&offset<data.length&&
      /^(?:xref\s|\d+\s+\d+\s+obj\b)/.test(data.subarray(offset,offset+32).toString('latin1'));
  }
  if(ext==='.hwp'){
    return data.length>=1024&&data.length%512===0&&data.subarray(0,8).toString('hex')==='d0cf11e0a1b11ae1'&&
      data.includes(Buffer.from('FileHeader\0','utf16le'))&&data.includes(Buffer.from('HWP Document File\0'));
  }
  if(ext==='.xls')return data.length>=512&&data.length%512===0&&data.subarray(0,8).toString('hex')==='d0cf11e0a1b11ae1'&&
    ['Workbook','Book'].some(s=>data.includes(Buffer.from(s+'\0','utf16le')));
  return Object.hasOwn(packages,ext)&&packageMatches(data,packages[ext]);
}

module.exports={matches,packages};
