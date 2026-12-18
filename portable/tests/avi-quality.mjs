import test from 'node:test'
import assert from 'node:assert/strict'
import {aviVideoProfile} from '../avi.js'

test('AVI · le débit VP8 suit la résolution et la cadence sans réduire le plancher SD',()=>{
  const sd=aviVideoProfile(640,480,25)
  const hd=aviVideoProfile(1280,720,30)
  const full=aviVideoProfile(1920,1080,30)
  const fast=aviVideoProfile(1920,1080,60)
  assert.equal(sd.bitrate,2500000)
  assert.ok(hd.bitrate>sd.bitrate && full.bitrate>hd.bitrate)
  assert.equal(fast.bitrate,2*full.bitrate)
  assert.equal(hd.latencyMode,'quality')
  assert.equal(hd.bitrateMode,'variable')
})

test('AVI · la fenêtre de lecture diminue aux débits élevés, audio compris',()=>{
  for(const fps of [15,24000/1001,30,60,120]){
    for(const [w,h] of [[320,180],[720,576],[1920,1080],[3840,2160]]){
      const {windowSeconds,bitrate}=aviVideoProfile(w,h,fps)
      assert.ok(bitrate<=48000000 && Number.isInteger(bitrate))
      assert.ok(windowSeconds>=2 && windowSeconds<=10)
      assert.ok(3*windowSeconds*(bitrate+96000)/8<=48*1024**2+1)
    }
  }
})

test('AVI · les dimensions et cadences incohérentes ne déclenchent pas de redimensionnement',()=>{
  for(const params of [[0,1,25],[1920,1080,NaN],[1,1,121],[3841,2160,25],[1,2.1,24]])
    assert.throws(()=>aviVideoProfile(...params))
})
