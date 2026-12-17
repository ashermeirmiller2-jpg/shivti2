'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizedContributors, uploadMetadata, writerConfig, verifyTarget, registerRecordingAdmin } = require('./recording-admin');

test('normalizes contributor names, deduplicates, and supports removing all',()=>{
  assert.deepEqual(normalizedContributors([' Chaim ', 'רפאל', 'CHAIM','  Gideon  A. ']),['Chaim','רפאל','Gideon A.']);
  assert.deepEqual(normalizedContributors([]),[]);
  for(const bad of [[],{},[''],['line\n break'],['x'.repeat(81)],Array(41).fill('Name')].slice(1)){
    assert.equal(normalizedContributors(bad),null);
  }
});
test('accepts Hebrew and mixed file names, rejects traversal and unsupported audio formats',()=>{
  assert.deepEqual(uploadMetadata('חנוכה   3.MP3'),{name:'חנוכה   3.MP3',mimeType:'audio/mpeg',demuxer:'mp3'});
  assert.equal(uploadMetadata('shiur.m4a').mimeType,'audio/mp4');
  assert.deepEqual(uploadMetadata('שיעור.oga'),{name:'שיעור.oga',mimeType:'audio/ogg',demuxer:'ogg'});
  assert.equal(uploadMetadata('shiur.OGA').demuxer,'ogg');
  assert.throws(()=>uploadMetadata('clip.oga.exe'),{uploadStatus:415});
  assert.throws(()=>uploadMetadata('../clip.mp3'),{uploadStatus:400});
  assert.throws(()=>uploadMetadata('folder\\clip.mp3'),{uploadStatus:400});
  assert.throws(()=>uploadMetadata('clip.mp3.exe'),{uploadStatus:415});
  assert.throws(()=>uploadMetadata(['clip.mp3']),{uploadStatus:400});
  assert.throws(()=>uploadMetadata('bad\u202e.mp3'),{uploadStatus:400});
});
test('only configured OAuth credentials enable upload',()=>{
  assert.equal(writerConfig({SHIVTI_UPLOAD_GOOGLE_CLIENT_ID:'id'}),null);
  assert.deepEqual(writerConfig({SHIVTI_UPLOAD_GOOGLE_CLIENT_ID:'id ',SHIVTI_UPLOAD_GOOGLE_CLIENT_SECRET:'secret',SHIVTI_UPLOAD_GOOGLE_REFRESH_TOKEN:'token'}),['id','secret','token']);
});
test('validates fresh Drive ancestry and destination permission',async()=>{
  const root='test-root-folder', child='test-child-folder', sub='test-child-subfolder', outside='test-unrelated-folder';
  const type='application/vnd.google-apps.folder';
  const all={
    [root]:{id:root,mimeType:type,capabilities:{canAddChildren:true}},
    [child]:{id:child,mimeType:type,parents:[root],capabilities:{canAddChildren:true}},
    [sub]:{id:sub,mimeType:type,parents:[child],capabilities:{canAddChildren:true}},
    [outside]:{id:outside,mimeType:type,parents:[],capabilities:{canAddChildren:true}},
  };
  const calls=[];
  const drive={files:{get(args){calls.push(args.fileId);return {data:all[args.fileId]};}}};
  await verifyTarget(drive,sub,root);
  assert.deepEqual(calls,[sub,child,root]);
  await assert.rejects(()=>verifyTarget(drive,outside,root),{uploadStatus:400});
  all[sub].capabilities.canAddChildren=false;
  await assert.rejects(()=>verifyTarget(drive,sub,root),{uploadStatus:403});
  all[sub].trashed=true;
  await assert.rejects(()=>verifyTarget(drive,sub,root),{uploadStatus:400});
});
test('only creates public reads and protects changes and uploads with the admin guard',async()=>{
  const routes={};
  const app=Object.fromEntries(['get','post','put'].map(method=>[method,(path,...callbacks)=>{routes[method+path]=callbacks;}]));
  const requireAdmin=()=>{};
  const multer=()=>({single(){ return ()=>{throw Error('Unexpected receipt.');}; }});
  multer.diskStorage=()=>({});
  let content={contributors:[]};
  registerRecordingAdmin(app,{requireAdmin,multer,google:{},env:{},rootFolderId:'test-root-folder',
    readContent:async()=>content,mutateContent:async fn=>fn(content),onUploaded(){throw Error('Unexpected upload.');}});
  assert.equal(routes['get/api/admin/contributors'][0],requireAdmin);
  assert.equal(routes['put/api/admin/contributors'][0],requireAdmin);
  assert.equal(routes['post/api/admin/recordings/upload'][0],requireAdmin);
  assert.equal(routes['get/api/admin/recordings/upload'][0],requireAdmin);
  assert.equal(routes['get/api/contributors'].length,1);
  assert(!routes['post/api/recordings/upload']);
  const reply=()=>({code:200,body:null,status(n){this.code=n;return this;},json(data){this.body=data;return this;}});
  const saved=reply();
  await routes['put/api/admin/contributors'][1]({body:{names:['Chaim','Yosef']}},saved);
  assert.deepEqual(saved.body,{names:['Chaim','Yosef']});
  const read=reply();
  await routes['get/api/contributors'][0]({},read);
  assert.deepEqual(read.body,{names:['Chaim','Yosef']});
  const clear=reply();
  await routes['put/api/admin/contributors'][1]({body:{names:[]}},clear);
  assert.deepEqual(content.contributors,[]);
  const disabled=reply();
  await routes['post/api/admin/recordings/upload'][1]({},disabled);
  assert.equal(disabled.code,503);
});
