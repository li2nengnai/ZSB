// ZSB / point typesetting. Mesh coordinates are letter centres, not reflective faces.
// One batch per subject. The original camera, node transforms, animation clock,
// interaction targets, labels and day/night switch stay with the host star map.
const TAU=Math.PI*2, PI=Math.PI, sin=Math.sin, cos=Math.cos;
const glslVertex=`
attribute vec4 glyph;             // atlas slot, em, tilt, optical weight
attribute vec4 layer;             // ink, motion, phase, clipping zone
uniform float angle;
uniform float opacity;
uniform float viewport;
uniform float dark;
uniform vec3 inks[5];
varying vec2 vUV;
varying vec4 colorInk;
varying float glyphSlot;
mat2 tilt(float a) {return mat2(cos(a),sin(a),-sin(a),cos(a));}
void main(){
 vec3 p=position;
 float k=layer.y, region=layer.w;
 float a=angle, base=glyph.z, weight=glyph.w;
 float scale=length(modelViewMatrix[0].xyz);
 vec2 view=vec2(modelViewMatrix[0].z,modelViewMatrix[1].z)/scale-vec2(0.,.285);
 float depth=.82;
 vec3 n=normal;
 if(k==1.) {
   p.xz=tilt(.16+2.*a+.58*view.x)*p.xz;
   p.yz=tilt(.20+.26*view.y)*p.yz;
   p.xy=tilt(.27)*p.xy;
   depth=clamp(p.z+.03,0.,1.);
   weight*=smoothstep(-.09,.32,p.z);
   // Preserve enough breathing room between the latitude bands along the limb.
   weight*=mix(.87,1.,smoothstep(.06,.55,abs(p.y)));
 } else if(k==2.) {
   p.xz=tilt(-2.*a)*p.xz;
   p.yz=tilt(.37+.10*sin(2.*a)+.11*view.y)*p.yz;
   p.xy=tilt(-.39+.16*view.x)*p.xy;
   depth=smoothstep(-1.5,1.5,p.z);
   weight*=mix(.69*smoothstep(.97,1.09,length(p.xy)),1.,smoothstep(-.10,.12,p.z));
   weight*=.22+.78*smoothstep(.07,.18,abs(length(p.xy)-1.28));
 } else if(k==3.) {
   mat2 xz=tilt(-.36+.23*sin(3.*a)+.45*view.x), yz=tilt(.15+.07*sin(2.*a)+.24*view.y);
   p.xz=xz*p.xz; n.xz=xz*n.xz;
   p.yz=yz*p.yz; n.yz=yz*n.yz;
   p.xy=tilt(-.045)*p.xy;
   depth=clamp(.36+.52*p.z+.28*n.z,0.,1.);
   weight*=smoothstep(-.08,.18,n.z);
   weight*=.65+.35*clamp(n.z,0.,1.);
 } else if(k==4.) {
   mat2 xz=tilt(.33+.19*sin(3.*a)+.36*view.x), yz=tilt(.33+.10*sin(2.*a)+.20*view.y);
   p.xz=xz*p.xz; p.yz=yz*p.yz; p.xy=tilt(-.10)*p.xy;
   depth=clamp(.42+.86*p.z,0.,1.);
   base-=.1;
 } else if(k==5.) {
   p.xz=tilt(-.22+.19*sin(3.*a)+.34*view.x)*p.xz;
   p.yz=tilt(.15+.05*sin(2.*a)+.15*view.y)*p.yz;
   p.xy=tilt(.045)*p.xy;
   depth=clamp(.42+p.z,.08,1.);
   base+=.045;
 } else if(k==6.) {
   float wave=.064*sin(3.*a-2.2*p.x);
   p.x*=.962;
   p.y+=wave*abs(p.x); p.z+=.075*sin(3.*a+p.x);
   p.xz=tilt(.12*sin(2.*a)+.21*view.x)*p.xz;
   p.xy=tilt(.13)*p.xy;
   depth=smoothstep(-.55,.52,p.z);
   base+=.13+wave*.55;
   weight*=mix(smoothstep(.04,.26,abs(p.x)),1.,smoothstep(-.20,.05,p.z));
 } else if(k==7.) {
   p.y+=.085*sin(4.*a-2.*p.x);
   depth=.66;
 }
 if(region==1.)weight*=smoothstep(.98,1.22,length(p.xy/vec2(.475,.232)));
 if(region==2.)weight*=smoothstep(.965,1.2,length(p.xy/vec2(.48,.174)));
 if(region==3.)weight*=smoothstep(.9,1.1,length((p.xy-vec2(.07,-.08))/vec2(.27,.22)));
 if(region==4.)weight*=smoothstep(.95,1.15,length((abs(p.xy)-vec2(.64,.085))/vec2(.255,.207)));
 if(k>0.)weight*=.61+.39*depth;
 float move=layer.z*.021+p.y*.23+p.x*.11;
 float pulse=1.-smoothstep(.0,.11,abs(fract(move-a+.5)-.5));
 vec3 tone=mix(inks[int(layer.x)],inks[0],.16*pulse);
 float em=glyph.y*(k==0.?1.:.85+.18*depth);
 vec3 origin=modelViewMatrix[3].xyz;
 vec3 mid=origin*(1.+p.z*scale/min(-.01,origin.z));
 float pxUnit=.5*viewport*projectionMatrix[1][1]*scale/max(-mid.z,.001);
 // A projected glyph has a true 3D centre but a camera-facing readable type face.
 em=max(em,min(glyph.y*1.25,(k==0.?7.8:7.6)/max(pxUnit,.001)));
 mid.xy+=scale*(p.xy+tilt(base)*((uv-.5)*em));
 gl_Position=projectionMatrix*vec4(mid,1.);
 vUV=uv;
 glyphSlot=glyph.x;
 colorInk=vec4(tone,clamp(weight*opacity,0.,1.));
}
`;
const glslFragment=`
uniform sampler2D atlas;
varying vec2 vUV;
varying vec4 colorInk;
varying float glyphSlot;
void main(){
  float i=floor(glyphSlot+.5);
  vec2 tile=vec2(mod(i,16.),5.-floor(i/16.));
  vec2 at=(tile+clamp(vUV,.02,.98))/vec2(16.,6.);
  float ink=smoothstep(.045,.64,texture2D(atlas,at,-.34).a);
  float a=ink*colorInk.a;
  if(a<.04)discard;
  gl_FragColor=vec4(colorInk.rgb,a);
  #include <colorspace_fragment>
}
`;
export const glyphModules=`
uniform vec3 paper;
uniform vec3 ink;
uniform vec3 lowInk;
uniform vec3 seal;
uniform float focus;
uniform float alpha;
uniform float phase;
varying vec3 viewNormal;
void main(){
  vec2 px=(gl_FragCoord.xy-typeGrid.xy)/typeGrid.zw;
  float mask=letterAt(px);
  if(!gl_FrontFacing)discard;
  if(mask<.06) discard;
  vec3 normal=normalize(viewNormal);
  float facing=max(.0,normal.z), lamp=clamp(.49+.46*dot(normal,normalize(vec3(-.56,.65,.72))),.05,1.);
  float cell=hash(floor(px));
  vec3 tone=mix(lowInk,ink,.45+.34*lamp);
  if(cell>.925)tone=mix(tone,seal,.42+.4*focus);
  float value=(.4+.35*facing+.22*lamp)*(.67+.30*focus);
  gl_FragColor=vec4(tone,mask*value*alpha);
  #include <colorspace_fragment>
}
`;

function characterSet(kind,emit) {
 const put=(x,y,z,ch,em,ink=0,w=1,m=0,b=0,clip=0,n=[0,0,1])=>emit(x,y,z,ch,em,ink,w,m,b,clip,n);
 const word=(x,y,z,str,em,ink=0,r=0,w=1,m=0)=>{
  [...str].forEach((ch,i)=>{const dx=(i-.5*(str.length-1))*em*.55;put(x+dx*cos(r),y+dx*sin(r),z,ch,em,ink,w,m,r)});
 };
 const metric=str=>{word(0,-1.045,.66,str,.222,0,0,.90);put(.277,-1.045,.66,'*',.15,3)};
 if(kind==='core'){
  for(let i=0;i<72;i++){
   const a=PI/2-TAU*i/72, major=i%9===0, mid=i%3===0, r=major?1.505:1.485;
   put(r*cos(a),r*sin(a),-.25,major?'+':mid?'|':':',major?.258:mid?.213:.165,major?3:mid?1:4,major?1:mid?.95:.79,0,a-PI/2);
   if(major)word(1.265*cos(a),1.265*sin(a),.36,String(i/9*3).padStart(2,'0'),.198,0,0,.99);
  }
  put(0,1.705,0,'^',.277,3);
  for(let j=-6;j<=6;j++){
   const lat=j*PI/14, r=.986*cos(lat), y=.986*sin(lat);
   const count=Math.max(6,Math.round(42*r/2)*2);
   for(let i=0;i<count;i++){
    const u=TAU*(i+(j%2?.44:0))/count,x=r*cos(u),z=r*sin(u);
    const graticule=i%Math.max(2,Math.round(count/6))===0;
    const ch=j===0?(i%3===0?'+':'='):graticule?(j%2?'|':'+'):'0110:100/'[(i*7+3*(j+7))%9];
    put(x,y,z,ch,j===0?.206:.215,graticule?0:j===0?2:1,graticule?.99:.93,1,0,1);
   }
  }
  // Longitudes describe the limb even as the far hemisphere falls away.
  for(let i=0;i<48;i++){
   const a=TAU*i/48;
   put(.994*cos(a),.994*sin(a),-.02,i%6?':':'+',i%6?.155:.18,i%6?4:1,i%6?.7:.93,0,a-PI/2);
  }
  for(let i=0;i<76;i++){
   const a=TAU*i/76;put(1.754*cos(a),0,1.754*sin(a),i===0?'*':i%9===0?'+':'-.:-'[i%4],i===0?.36:i%9===0?.21:.179,i%9===0?3:2,.98,2,0,1);
  }
  word(0,0,1.07,'500',.471,0);
 } else if(kind==='octa'){
  const sides=6,r=.786;
  for(const sign of [1,-1]){
   for(let facet=0;facet<sides;facet++){
    const a=TAU*facet/sides,b=TAU*(facet+1)/sides,mid=(a+b)/2;
    const normal=[.86*cos(mid),sign*.51,.86*sin(mid)];
    for(let row=1;row<=6;row++){
     const u=row/6;
     for(let m=0;m<row;m++){
      const t=m/row;
      const x=r*u*((1-t)*cos(a)+t*cos(b)),z=r*u*((1-t)*sin(a)+t*sin(b)),y=sign*1.135*(1-u);
      if(row===6&&sign<0)continue;
      const ch=row===6?(m===0?'+':'='):m===0?(x*sign<0?'/':'|'):'1x0:+f2/()'[(row*3+m+facet)%10];
      put(x,y,z,ch,m===0?.242:.194,m===0?0:row===6?2:1,m===0?1:row===6?.98:.91,3,0,2,normal);
     }
    }
   }
   put(0,1.135*sign,0,'+',.26,3,1,3);
  }
  for(let i=-10;i<=10;i++){if(Math.abs(i)<=4)continue;const t=i/9;put(t,.458*sin(t*4.52),.11,i%4===0?'+':'.',.235,i%4===0?3:2,.87,7);}
  word(0,0,1,'d/dx',.328,0);
 } else if(kind==='icosa'){
  for(const z of [-.245,.175]){
   for(const s of [-1,1]){
    for(let i=-4;i<=4;i++){
     put(i*.155,s*.563,z,Math.abs(i)===4?'+':'=',.225,z<0?4:0,z<0?.80:1,4);
     if(i>-3&&i<3)put(s*.621,i*.186,z,'|',.215,z<0?4:0,z<0?.72:.98,4);
    }
   }
  }
  for(const s of [-1,1]){
   for(let i=-1.5;i<=1.5;i++){
    const t=i*.268;put(s*.79,t,-.04,'=',.247,2,1,4);put(t,s*.731,-.04,'|',.242,2,1,4);
   }
   for(let x=-3;x<=3;x++)put(x*.143,s*.355,.217,x%2===0?'1':'0',.186,1,.89,4);
   put(s*.455,0,.24,s<0?'[':']',.31,1,.98,4);
   put(s*.435,s*.35,.18,s<0?'o':'+',.217,3,1,4);
  }
  word(.0,.0,.31,'01',.432,0,0,1,4);metric('150');
 } else if(kind==='obelisk'){
  for(let i=0;i<5;i++){
   const x=(i-2)*.321,y=.736+.082*sin(i*1.2)+.017*i,z=.18-.67*x*x;
   for(let j=0;j<=7;j++){
    const p=y-j*.196;
    put(x,p,z+.126,j===0?'O':j===7?'=':'0X1|I+'[(j+3*i)%6],.226,j===0?2:0,.99,5);
    put(x-.126,p-.026,z,j===0?'_':j===7?'+':'|',.218,1,.78,5);
   }
  }
  for(const sign of [-1,1]){
   for(let i=-5;i<=5;i++){const x=i*.164;put(x,.39*sign+.052*sin(x*3.5)+.023,.38-.67*x*x,i===5?'+':'=',.22,i===5?3:2,1,5);}
  }
  put(.853,-.514,.13,'#',.255,3,.98,5);metric('100');
 } else if(kind==='dodeca'){
  for(let i=0;i<56;i++){
   const u=TAU*(i+.5)/56;
   const x=1.08*sin(u),y=.526*sin(2*u),z=.4*cos(u),dx=1.08*cos(u),dy=1.052*cos(2*u),len=Math.hypot(dx,dy);
   let tilt=Math.atan2(dy,dx)-(dx<0?PI:0);
   const ch=String.fromCharCode((i<28?65:97)+(i%28)%26);
   put(x,y,z,ch,.213,i%7===0?2:1,.99,6,tilt,4);
   if(i%2===0)for(const s of [-1,1]){
    put(x-s*.113*dy/len,y+s*.113*dx/len,z-.017,i%8===0?'+':'.',.163,i%8===0?2:0,i%8===0?.85:.64,6,tilt,4);
   }
  }
  for(const s of [-1,1])word(.64*s,.085*s,.65,s<0?'Aa':'Zz',.354,0,.13);
 }
}
export function glyphModel(kind,root,host){
 const {Material,Mesh,Buffer,Attr,Color,openAtlas,closeAtlas,alphabet}=host;
 const atlas=openAtlas();if(!atlas)return null;
 const xyz=[],uv=[],normals=[],letters=[],layers=[],indices=[];
 characterSet(kind,(x,y,z,ch,em,ink,w,m,b,clip,n)=>{
  const slot=alphabet.indexOf(ch);
  if(slot<0||ch.length!==1)throw Error('Unknown printable glyph '+ch);
  const idx=xyz.length/3;
  for(let j=0;j<4;j++){
   xyz.push(x,y,z);uv.push(j&1,j>>1);normals.push(...n);
   letters.push(slot,em,b,w);layers.push(ink,m,idx/4,clip);
  }
  indices.push(idx,idx+1,idx+2,idx+2,idx+1,idx+3);
 });
 const geo=new Buffer();geo.setIndex(indices);
 for(const [name,values,size] of [['position',xyz,3],['normal',normals,3],['uv',uv,2],['glyph',letters,4],['layer',layers,4]])geo.setAttribute(name,new Attr(values,size));
 const inks=Array.from({length:5},()=>new Color);
 const uniforms={atlas:{value:atlas},inks:{value:inks},opacity:{value:1},angle:{value:0},dark:{value:0},viewport:{value:innerHeight}};
 const mat=new Material({uniforms,vertexShader:glslVertex,fragmentShader:glslFragment,transparent:true,depthTest:true,depthWrite:true});
 mat.onBeforeRender=renderer=>{uniforms.viewport.value=renderer.domElement.clientHeight||innerHeight;};
 const mesh=new Mesh(geo,mat);mesh.renderOrder=kind==='core'?8:6;mesh.visible=false;root.add(mesh);
 return {
  show(yes){mesh.visible=yes},
  theme(dark){
   const accent=dark?{core:0x8ec7c4,octa:0x7fcab4,icosa:0x81c2d1,obelisk:0xd99578,dodeca:0x99c7c2}
                    :{core:0x13434b,octa:0x15554d,icosa:0x1b5669,obelisk:0x773d2e,dodeca:0x1b4c4d};
   const palette=dark?[0xf3ede0,accent[kind],0xe4b26b,0xd96b59,0xa19a8c]:[0x221c16,accent[kind],0x8f5a2b,0xa63a2d,0x5a5042];
   inks.forEach((c,i)=>c.setHex(palette[i]));uniforms.dark.value=+dark;
  },
  state(phase,value){uniforms.angle.value=TAU*phase;uniforms.opacity.value=value},
  dispose(){mesh.removeFromParent();geo.dispose();mat.dispose();closeAtlas(atlas)}
 };
}
