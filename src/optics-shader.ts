// The same program serves all preview tiles, playback and export. Source textures
// use premultiplied alpha so interpolation never bleeds black into soft edges.
const modes = [
  'op-motion', 'op-zoomblur', 'op-spinblur', 'op-frost', 'op-rgb', 'op-signal',
  'op-tear', 'op-blocks', 'op-kaleido', 'op-wave', 'op-fish', 'op-swirl', 'op-ripple',
  'op-comic', 'op-sketch', 'op-emboss', 'op-dots', 'op-poster', 'op-neon', 'op-reflection',
]

const vertex = `#version 300 es
void main() {
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}
`

const fragment = `#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec2 size;
uniform float k, t;
uniform int mode;
out vec4 color;
vec4 readAt(vec2 p){return texture(image,1.-abs(mod(p,2.)-1.));}
vec3 straight(vec4 c){return c.rgb/max(.0001,c.a);}
float gray(vec3 c){return dot(c, vec3(.299,.587,.114));}
float light(vec2 p){return gray(straight(readAt(p)));}
float noise2(vec2 p){
  vec3 a=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
vec2 rotate(vec2 p,float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c)*p;}
vec4 separate(vec2 p,vec2 delta){
  vec4 center=readAt(p);
  vec3 left=straight(readAt(p-delta)),right=straight(readAt(p+delta));
  return vec4(left.r*center.a,center.g,right.b*center.a,center.a);
}

void main(){
  vec2 p=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size;
  vec2 aspect=size/min(size.x,size.y);
  vec2 q=(p-.5)*aspect;
  float r=length(q);
  if(mode<=2){
    // Motion, radial zoom and circular aperture integration.
    vec4 sum=vec4(0.);
    for(int i=-8;i<=8;i++){
      float a=float(i)*k/8.;
      vec2 samplePoint=mode==0?q+vec2(.06,.012)*a:
                       mode==1?q*(1.-.14*(a+k)):rotate(q,a*.13);
      sum+=readAt(.5+samplePoint/aspect);
    }
    color=sum/17.;return;
  }
  if(mode==3){
    vec2 grid=floor(q*min(510.,min(size.x,size.y)));
    vec2 offset=vec2(noise2(grid),noise2(grid+21.162))-.5;
    color=readAt(p+.074*k*offset/aspect);return;
  }
  if(mode==4){
    color=separate(p,k*(.019+.008*sin(t*3.2))*vec2(1.,.35*cos(t*2.))/aspect);return;
  }
  if(mode==5){
    float band=floor(p.y*29.);
    float n=noise2(vec2(band,floor(t*5.)));
    float shift=(n-.5)*step(.24,abs(n-.5));
    p.x+=k*(shift*.23+.002*sin(p.y*450.+t*16.));
    color=separate(p,vec2(.009+.03*abs(shift),0.)*k);return;
  }
  if(mode==6){
    float row=fract(p.y-.28*t);
    float tear=step(row,.18)*exp(-row*16.);
    p.x+=k*(.24*tear+.012*sin(39.*row));
    color=readAt(p);return;
  }
  if(mode==7){
    vec2 cell=floor(p*vec2(11.,16.)*aspect);
    float seed=noise2(cell+floor(t*3.));
    vec2 delta=vec2(noise2(cell+9.),noise2(cell-7.))-.5;
    p+=step(.67,seed)*k*delta*.37/aspect;
    color=readAt(p);return;
  }
  if(mode==8){
    float wedge=.52359878;
    float a=abs(mod(atan(q.y,q.x)+t*.22,2.*wedge)-wedge);
    vec2 ray=rotate(vec2(cos(a),sin(a))*r,.6*sin(t*.6)+.21);
    color=mix(readAt(p),readAt(.5+ray/aspect),k);return;
  }
  if(mode==9)q+=vec2(sin(17.*q.y+t*2.7),cos(13.*q.x+t*2.2))*.042*k;
  if(mode==10)q*=1.-.91*k*max(0.,1.-r*1.62);
  if(mode==11)q=rotate(q,k*(3.3+sin(t*1.9))*pow(max(0.,1.-r*1.7),2.));
  if(mode==12)q+=q/max(.0001,r)*sin(54.*r-5.*t)*k*.037*smoothstep(0.,.1,r);
  if(mode<=12){color=readAt(.5+q/aspect);return;}
  if(mode==19){
    float depth=p.y-.58;
    float wave=(.0008+.009*depth)*(sin(119.*depth+t*4.)+cos(226.*depth-t*2.3));
    vec4 mirror=readAt(vec2(p.x+step(0.,depth)*wave,.7-abs(depth)));
    if(depth>0.) mirror.rgb=mix(vec3(gray(mirror.rgb)),mirror.rgb,.75)*(.8-.68*depth);
    color=mix(readAt(p),mirror,k);return;
  }

  vec4 base=readAt(p);
  vec3 rgb=straight(base);
  float lum=gray(rgb);
  vec2 delta=max(1./size,.00165/aspect);
  float dx=light(p+vec2(delta.x,0.))-light(p-vec2(delta.x,0.));
  float dy=light(p+vec2(0.,delta.y))-light(p-vec2(0.,delta.y));
  float edge=length(vec2(dx,dy));
  vec3 art;
  if(mode==13){
    vec3 ink=floor(clamp(mix(vec3(lum),rgb,1.38),0.,1.)*6.+.5)/6.;
    art=mix(ink,vec3(.045,.035,.065),smoothstep(.09,.32,edge));
  }else if(mode==14){
    art=vec3(1.,.99,.963)*max(0.,.84+.16*lum-2.9*edge);
  }else if(mode==15){
    art=vec3(.5+(dx+dy)*1.75);
  }else if(mode==16){
    vec2 cell=fract(rotate(q,.54)*min(88.,min(size.x,size.y)/4.))-.5;
    float d=length(cell)-.61*sqrt(max(0.,1.-lum));
    art=mix(vec3(.06,.08,.16),vec3(1.,.94,.8),smoothstep(-.05,.05,d));
  }else if(mode==17){
    art=floor(rgb*3.+.5)/3.;
  }else{
    vec3 tint=.56+.44*cos(6.283*(lum+vec3(.12,.64,.81)));
    art=.02*rgb+tint*smoothstep(.02,.32,edge)+.66*smoothstep(.3,.75,edge);
  }
  color=vec4(mix(base.rgb,clamp(art,0.,1.)*base.a,k),base.a);
}
`

function createRenderer(){
  const canvas=document.createElement('canvas')
  const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,depth:false,stencil:false,antialias:false})
  if(!gl)return null
  const program=gl.createProgram()
  if(!program)return null
  for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
    const shader=gl.createShader(type)
    if(!shader)return null
    gl.shaderSource(shader,code)
    gl.compileShader(shader)
    gl.attachShader(program,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))return null
  gl.useProgram(program)
  const loc=(key:string)=>gl.getUniformLocation(program,key)
  const size=loc('size'),mode=loc('mode'),k=loc('k'),time=loc('t')
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true)
  const image=gl.createTexture()
  if(!image)return null
  gl.bindTexture(gl.TEXTURE_2D,image)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
  const max=gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
  canvas.addEventListener('webglcontextlost',event=>event.preventDefault())
  canvas.addEventListener('webglcontextrestored',()=>{ renderer=undefined })
  let w=0,h=0
  return (ctx:CanvasRenderingContext2D,source:HTMLCanvasElement,index:number,strength:number,t:number)=>{
    if(gl.isContextLost()||source.width>max||source.height>max)return false
    if(w!==source.width||h!==source.height){
      w=canvas.width=source.width
      h=canvas.height=source.height
      gl.viewport(0,0,w,h)
      gl.uniform2f(size,w,h)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source)
    }else{
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,source)
    }
    gl.uniform1i(mode,index)
    gl.uniform1f(k,strength)
    gl.uniform1f(time,t)
    gl.drawArrays(gl.TRIANGLES,0,3)
    ctx.drawImage(canvas,0,0)
    return true
  }
}

let renderer: ReturnType<typeof createRenderer> | undefined
export function drawOpticShader(ctx:CanvasRenderingContext2D,source:HTMLCanvasElement,id:string,k:number,t:number) {
  const index=modes.indexOf(id)
  if(index<0)return false
  if(renderer===undefined)renderer=createRenderer()
  return renderer?.(ctx,source,index,k,t)??false
}
