const test=require('node:test'),assert=require('node:assert/strict');
const {imageTitle}=require('./image-title');
const row=(text,y,h,confidence=90)=>[{text,y,h,confidence}];
test('uses a readable title from the image',()=>{
 assert.equal(imageTitle([row('Title: Summer Market',10,32),row('Site: North',80,14)],300,'photo.jpg'),'Summer Market');
 assert.equal(imageTitle([row('SUMMER MARKET',10,32),row('Date: 2026-06-15',80,14)],300,'photo.jpg'),'SUMMER MARKET');
});
test('falls back to filename when no reliable heading is visible',()=>{
 assert.equal(imageTitle([row('blur',5,40,22)],300,'photo.jpg'),'photo');
 assert.equal(imageTitle([row('Site: North',10,20)],300,'photo.jpg'),'photo');
});
