import {test} from 'node:test'
import assert from 'node:assert/strict'
import {drawOptic, optics} from '../src/optics.ts'

test('optic cards have unique persistent ids, names and searchable keywords',()=>{
  assert.equal(new Set(optics.map(item=>item.id)).size,optics.length)
  assert.equal(new Set(optics.map(item=>item.name)).size,optics.length)
  for(const {id,name,tags,strength} of optics){
    assert.match(id,/^op-[a-z0-9-]+$/)
    assert.match(name,/\p{Script=Han}/u)
    assert.match(tags,/[a-z]/i)
    assert.ok(strength>0 && strength<=1)
  }
})

test('strength zero and missing effects are identity draws',()=>{
  const source={width:1920,height:1080}
  const draws=[]
  const target={drawImage(...args){draws.push(args)}}
  for(const {id} of optics)drawOptic(target,source,id,0,1,.5)
  drawOptic(target,source,'op-unknown',1,1,.5)
  assert.equal(draws.length,optics.length+1)
  for(const draw of draws)assert.deepEqual(draw,[source,0,0])
})

function cameraFrame(source,id,t,progress){
  const frame={depth:0}
  const target={
    save(){frame.depth++},
    restore(){frame.depth--},
    translate(x,y){Object.assign(frame,{x,y})},
    rotate(angle){frame.angle=angle},
    scale(x,y){assert.equal(x,y);frame.scale=x},
    drawImage(image,x,y){assert.deepEqual([image,x,y],[source,-source.width/2,-source.height/2])},
  }
  drawOptic(target,source,id,1,t,progress)
  assert.equal(frame.depth,0)
  return frame
}

test('camera motion covers the frame and reproduces the same position after a seek',()=>{
  for(const {id} of optics.filter(item=>item.category==='运镜')){
    for(const [width,height] of [[1080,1920],[3440,1440],[513,513]]){
      const src={width,height}
      const initial=cameraFrame(src,id,0,0)
      for(let i=1;i<=60;i++){
        const {x,y,angle,scale}=cameraFrame(src,id,i*.097,i/60)
        for(const dx of [-x,width-x])for(const dy of [-y,height-y]){
          const u=(Math.cos(angle)*dx+Math.sin(angle)*dy)/scale
          const v=(-Math.sin(angle)*dx+Math.cos(angle)*dy)/scale
          assert.ok(Math.abs(u)<=width/2+1e-6 && Math.abs(v)<=height/2+1e-6,id)
        }
      }
      assert.deepEqual(cameraFrame(src,id,0,0),initial)
    }
  }
})
