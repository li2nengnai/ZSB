import * as THREE from "three";

export type InstrumentRole = "core" | "octa" | "icosa" | "obelisk" | "dodeca";
type V = [number,number,number];
const shadeVertex = /* glsl */ `
attribute float finish;
attribute float joint;
uniform float angle;
varying vec3 n;
varying vec3 p;
varying float alloy;
mat2 rot(float a){ return mat2(cos(a),sin(a),-sin(a),cos(a)); }
void main() {
  vec3 q=position; vec3 faceNormal=normal;
  // The relief shares the glyph plate's camera-relative coordinates.
  float scale=length(modelViewMatrix[0].xyz);
  float yaw=modelViewMatrix[0].z/scale;
  float pitch=modelViewMatrix[1].z/scale;
  // Invert the object's orbit: these compact objects keep their engraved face readable.
  vec3 sourceNormal=normalize(faceNormal);
  if(joint> .5 && joint<1.5) {
    float ax=.21*sin(3.*angle)+.27*yaw;
    float az=.10*sin(2.*angle)+.17*pitch;
    q.xz=rot(ax)*q.xz;
    q.yz=rot(az)*q.yz;
    sourceNormal.xz=rot(ax)*sourceNormal.xz;
    sourceNormal.yz=rot(az)*sourceNormal.yz;
  } else if (joint>1.5) {
    float ax=.08+.12*yaw+.08*sin(2.*angle);
    float ay=.12+.15*pitch;
    q.xz=rot(ax)*q.xz; q.yz=rot(ay)*q.yz;
    sourceNormal.xz=rot(ax)*sourceNormal.xz; sourceNormal.yz=rot(ay)*sourceNormal.yz;
  }
  q.xy+=vec2(yaw,pitch-.28)*q.z*.12;
  p=q;
  n=sourceNormal;
  alloy=finish;
  gl_Position=projectionMatrix*vec4(modelViewMatrix[3].xyz+scale*q,1.);
}
`;
const shadeFragment= /* glsl */ `
uniform vec3 paint[5];
uniform float opacity;
varying vec3 n;
varying vec3 p;
varying float alloy;
void main(){
  vec3 N=normalize(n)*(gl_FrontFacing?1.:-1.);
  vec3 L=normalize(vec3(-.51,.58,.64));
  vec3 H=normalize(L+vec3(0.,0.,1.));
  float d=max(dot(N,L),0.);
  float back=smoothstep(.2,.95,dot(N,normalize(vec3(.84,-.18,.43))));
  float spec=pow(max(dot(N,H),0.),alloy<.6?30.:alloy<1.6?13.:19.);
  float grain=sin(p.y*360.+1.7*sin(p.x*89.))*.5+.5;
  vec3 base=paint[int(floor(alloy+.5))];
  float lite=.53+.45*d+.08*back;
  vec3 c=base*lite+vec3(.55,.37,.18)*spec*(alloy<.6?.27:.09)*(grain*.11+.89);
  c=mix(c,base,.07);
  gl_FragColor=vec4(c,opacity);
  #include <colorspace_fragment>
}
`;

function sculpture(role:InstrumentRole){
  const position:number[]=[], normals:number[]=[], metals:number[]=[], joints:number[]=[];
  const push=(p:V,n:V,finish:number,joint:number)=>{
    position.push(...p);normals.push(...n);metals.push(finish);joints.push(joint);
  };
  const tri=(a:V,b:V,c:V,f:number,j:number)=>{
    const u = new THREE.Vector3().fromArray(b).sub(new THREE.Vector3().fromArray(a));
    const v = new THREE.Vector3().fromArray(c).sub(new THREE.Vector3().fromArray(a));
    const n = u.cross(v).normalize().toArray() as V;
    for(const p of [a,b,c])push(p,n,f,j);
  };
  const quad=(a:V,b:V,c:V,d:V,f:number,j=0)=>{tri(a,b,c,f,j);tri(a,c,d,f,j);};
  const part=(src:THREE.BufferGeometry,x:number,y:number,z:number,rx:number,ry:number,rz:number,f:number,j=0)=>{
    const g=src.index?src.toNonIndexed():src, mat=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx,ry,rz));
    mat.setPosition(x,y,z);
    g.applyMatrix4(mat);
    const a=g.getAttribute("position"),b=g.getAttribute("normal");
    for(let i=0;i<a.count;i++)push([a.getX(i),a.getY(i),a.getZ(i)],[b.getX(i),b.getY(i),b.getZ(i)],f,j);
    g.dispose();if(src!==g)src.dispose();
  };
  const disk=(r0:number,r1:number,depth:number,z:number,f:number,j=0)=>{
    part(new THREE.CylinderGeometry(r0,r1,depth,48,1),0,0,z,Math.PI/2,0,0,f,j);
  };
  const ring=(rad:number,t:number,z:number,f:number,rx=0,ry=0,rz=0,j=0)=>{
    part(new THREE.TorusGeometry(rad,t,6,44),0,0,z,rx,ry,rz,f,j);
  };
  const box=(w:number,h:number,depth:number,x:number,y:number,z:number,f:number,j=0)=>{
    part(new THREE.BoxGeometry(w,h,depth),x,y,z,0,0,0,f,j);
  };
  if(role==="core"){
    // Bronze case, raised milled bezel and mineral enamel, all with depth.
    disk(1.40,1.31,.21,-.46,0);
    disk(1.336,1.378,.085,-.342,0);
    disk(1.195,1.24,.045,-.295,2);
    ring(1.383,.023,-.290,3);
    ring(1.234,.017,-.26,0);
    ring(.997,.022,-.242,3);
    ring(1.605,.017,-.1,0,.80,.22,-.33,2);
    ring(1.62,.012,-.124,3,-.61,.1,.29,2);
    // Rear cut-out screw heads at the cardinal bearings.
    for(let i=0;i<4;i++){
      const a=Math.PI*.5*i,x=1.31*Math.cos(a),y=1.31*Math.sin(a);
      part(new THREE.CylinderGeometry(.038,.046,.027,7),x,y,-.245,Math.PI/2,0,0,3);
    }
  } else if(role==="octa"){
    const apex:V=[0,1.095,-.09],base:V=[0,-1.10,-.09];
    const ring:V[]=[];
    for(let i=0;i<4;i++){const a=Math.PI*.5*i+.48;ring.push([.71*Math.cos(a),.02,.70*Math.sin(a)-.055]);}
    for(let i=0;i<4;i++){
      const next=ring[(i+1)%4];
      tri(apex,ring[i],next,i%2===0?1:2,1);
      tri(base,next,ring[i],i%2===0?2:1,1);
    }
  } else if(role==="icosa"){
    const chip=(a:number,b:number,h:number):V=>[.77*(a-b),.39*(a+b-1)+h-.48,.47*(2-a-b)-.045];
    quad(chip(0,0,0),chip(1,0,0),chip(1,0,1),chip(0,0,1),2,1);
    quad(chip(0,1,0),chip(0,0,0),chip(0,0,1),chip(0,1,1),1,1);
    quad(chip(0,0,1),chip(1,0,1),chip(1,1,1),chip(0,1,1),0,1);
    // Thin backing and contacts, not a flat grid stamped into the scene.
    const b=(a:number,x:number,h:number):V=>[.82*(a-x),.405*(a+x-1)+h-.50,.47*(2-a-x)-.09];
    quad(b(0,0,-.061),b(1,0,-.061),b(1,0,.055),b(0,0,.055),3,1);
    quad(b(0,1,-.061),b(0,0,-.061),b(0,0,.055),b(0,1,.055),0,1);
  } else if(role==="obelisk"){
    box(.84,1.08,.28,0,-.02,-.17,2,1);
    box(.69,.88,.024,0,-.024,-.02,1,1);
    box(.99,.12,.35,0,-.545,-.17,0,1);
    box(1.17,.12,.42,0,-.70,-.16,3,1);
    box(1.41,.11,.45,0,-.858,-.14,0,1);
    tri([-.57,.70,-.07],[.57,.70,-.07],[0,1.085,-.10],1,1);
    tri([.57,.70,-.07],[.57,.70,-.34],[0,1.085,-.10],0,1);
  } else {
    for(const sign of [-1,1]){
      const top:V=[0,.32,.125], edge:V=[sign*1.02,.59,-.17], bottom:V=[0,-.57,.125],corner:V=[sign*1.02,-.34,-.17];
      quad(top,bottom,corner,edge,1);
      const down=(p:V):V=>[p[0],p[1]-.105,p[2]-.093];
      quad(bottom,down(bottom),down(corner),corner,0);
      quad(corner,down(corner),down(edge),edge,2);
      // Fold, backing and asymmetric page ribbon.
      quad([0,-.69,.04],[0,-.78,-.07],[sign*1.15,-.47,-.31],[sign*1.15,-.38,-.23],2);
      if(sign>0)quad([.43,-.43,.06],[.54,-.405,.035],[.55,-.66,.06],[.44,-.685,.088],4);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(position,3));
  g.setAttribute("normal",new THREE.Float32BufferAttribute(normals,3));
  g.setAttribute("finish",new THREE.Float32BufferAttribute(metals,1));
  g.setAttribute("joint",new THREE.Float32BufferAttribute(joints,1));
  return g;
}

export function makeInstrumentRelief(role: InstrumentRole, root: THREE.Object3D) {
  const ink=Array.from({length:5},()=>new THREE.Color());
  const material=new THREE.ShaderMaterial({
    uniforms:{paint:{value:ink},opacity:{value:1},angle:{value:0}},
    vertexShader:shadeVertex,fragmentShader:shadeFragment,side:THREE.DoubleSide,
    transparent:true,depthWrite:true,forceSinglePass:true,
  });
  const mesh=new THREE.Mesh(sculpture(role),material);
  mesh.renderOrder=5;
  mesh.visible=false;
  root.add(mesh);
  const color={
    core:[[0xa76d35,0xe0b07a,0x305659,0xe0b57a,0x6c2926],[0xc2935b,0xdac49a,0x514336,0xe5c08a,0x8e402f]],
    octa:[[0x996b42,0xc0d3c7,0x87aca2,0xd2a15d,0x9c5240],[0x997754,0x315d59,0x20453f,0xb38b52,0x72432f]],
    icosa:[[0x4d756d,0xc1d3c4,0x90b3aa,0xb98c56,0x844330],[0x567e73,0x324f4d,0x254443,0xd4a875,0x944c3b]],
    obelisk:[[0x925344,0xd9b8a3,0xbc9281,0xbd8c5b,0x7d3029],[0x88493a,0x684439,0x513530,0xb18654,0x9e4731]],
    dodeca:[[0xb18a63,0xf8e9cf,0x8d6646,0xb19a77,0xa84d38],[0xa48361,0x534636,0x4c3628,0xa68e66,0xb86241]],
  } as const;
  return {
    theme(dark:boolean){color[role][dark?1:0].forEach((v,i)=>ink[i].setHex(v));},
    show(v:boolean){mesh.visible=v;},
    state(phase:number, opacity:number){
      material.uniforms.angle.value=Math.PI*2*phase;
      material.uniforms.opacity.value=opacity;
      material.depthWrite=opacity>.52;
    },
    dispose(){mesh.removeFromParent();mesh.geometry.dispose();material.dispose();},
  };
}
