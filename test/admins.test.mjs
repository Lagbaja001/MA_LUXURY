import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {shiftDate} from '../public/pricing.js';

const directory = await mkdtemp(join(tmpdir(),'luxury-admins-test-'));
const password = 'isolated-fixture-password', theirs = 'another-fixture-password', dbPath = join(directory,'admins.sqlite');
Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:dbPath,OWNER_EMAIL:'Owner@example.test',OWNER_PASSWORD:password,RESEND_API_KEY:'fixture',EMAIL_FROM:'Fixture <fixture@example.test>'});
const mail = [];
globalThis.fetch = async (url,options)=>{ assert.equal(new URL(url).host,'api.resend.com'); mail.push(JSON.parse(options.body)); return Response.json({id:'fixture'}); };
const {fetchLocal} = await import('../local.mjs');
const db = new DatabaseSync(dbPath);
test.after(async()=>{ db.close(); await rm(directory,{force:true,recursive:true}); });
const origin = 'http://localhost:4461';
let address = 1;
const client = () => {
  let cookie = '';
  const ip = '10.0.1.'+address++;
  return async (path,data)=>{
    const response = await fetchLocal(new Request(origin+'/api/'+path,data===undefined ? {headers:{Cookie:cookie,'x-real-ip':ip}}
      : {method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie,'x-real-ip':ip},body:JSON.stringify(data)}));
    const set = response.headers.get('Set-Cookie');
    if (set) cookie = set.split(';')[0];
    return {...await response.json(),code:response.status};
  };
};
const tokenIn = link => new URLSearchParams(new URL(link).hash.slice(1)).get('token');
const owner = client(), ada = client();

test('the main admin adds another admin, who signs in with their own password and name',async()=>{
  assert.equal((await owner('login',{email:'owner@example.test',password})).code,200);
  assert.equal((await owner('session')).user.main,true);
  assert.equal((await client()('admins')).code,401);
  assert.equal((await owner('admins',{action:'invite',name:' ',email:'ada@example.test'})).code,400);
  assert.equal((await owner('admins',{action:'invite',name:'Ada',email:'owner@example.test'})).code,409);
  const first = await owner('admins',{action:'invite',name:'Ada <b>Obi</b>',email:'ada@example.test'});
  assert.equal(first.emailed,true);
  assert.ok(mail.at(-1).html.includes('Ada &lt;b&gt;Obi&lt;/b&gt;') && mail.at(-1).text.includes(first.link));
  const invite = await owner('admins',{action:'invite',name:'Ada Obi',email:'ada@example.test'});   // sent again: the first link stops working
  assert.equal((await ada('login',{email:'ada@example.test',password:theirs})).code,401);
  assert.equal((await ada('staff-activate',{email:'ada@example.test',password:theirs,token:tokenIn(first.link)})).code,400);
  assert.equal((await ada('staff-activate',{email:'ada@example.test',password:theirs,token:tokenIn(invite.link)})).user.role,'owner');
  const {user} = await ada('session');
  assert.deepEqual([user.name,user.role,user.main],['Ada Obi','owner',false]);
  assert.equal((await ada('dashboard')).code,200);
  assert.equal((await ada('finance')).code,200);
  assert.equal((await client()('login',{email:'ada@example.test',password:theirs})).code,200);
  assert.equal((await owner('admins',{action:'invite',name:'Ada Obi',email:'ada@example.test'})).code,409);
});

test('what an admin does carries their name',async()=>{
  const {today} = await ada('rooms');
  assert.equal((await ada('walk-in',{guestName:'Bola Ade',room:'derry',arrival:shiftDate(today,5),departure:shiftDate(today,7)})).code,201);
  const entries = (await owner('log-book')).entries;
  assert.equal(entries.find(entry=>entry.details.includes('Bola Ade')).author,'Ada Obi');
  assert.equal((await owner('dashboard')).bookings.find(b=>b.guest_name==='Bola Ade').recorded_by,'Ada Obi');
  assert.equal((await owner('admins',{action:'my-name',name:'Main Person'})).name,'Main Person');
  assert.equal((await owner('login',{email:'owner@example.test',password})).code,200);
  assert.equal((await owner('session')).user.name,'Main Person');   // signing in again keeps it
});

test('only the main admin adds, pauses or removes admins, and nobody can touch the main one',async()=>{
  const {admins,manage} = await ada('admins');
  assert.equal(manage,false);
  assert.deepEqual(admins.map(a=>[a.name,a.main,a.you,a.status]),[['Main Person',true,false,'active'],['Ada Obi',false,true,'active']]);
  assert.ok(admins.every(a=>!('password' in a)));
  const [main,other] = admins;
  for (const action of ['invite','pause','remove']) assert.equal((await ada('admins',{action,id:other.id,name:'X',email:'x@example.test'})).code,403);
  for (const action of ['pause','remove']) assert.equal((await owner('admins',{action,id:main.id})).code,404);
  const staff = client(), hire = await owner('staff-invite',{email:'staff@example.test',role:'manager'});
  assert.equal((await staff('staff-activate',{email:'staff@example.test',password:theirs,token:tokenIn(hire.link)})).user.role,'staff');
  assert.equal((await staff('admins')).code,403);
  assert.equal((await staff('admins',{action:'my-name',name:'X'})).code,403);
  assert.equal((await owner('staff-invite',{email:'ada@example.test',role:'manager'})).code,409);

  assert.equal((await owner('admins',{action:'pause',id:other.id})).code,200);
  assert.equal((await ada('dashboard')).code,401);
  assert.equal((await ada('login',{email:'ada@example.test',password:theirs})).code,403);
  assert.equal((await owner('admins',{action:'restore',id:other.id})).code,200);
  assert.equal((await ada('login',{email:'ada@example.test',password:theirs})).code,200);
});

test('an added admin can reset their password by email; the main one can’t',async()=>{
  mail.length = 0;
  assert.equal((await client()('password-forgot',{email:'owner@example.test'})).code,200);
  assert.equal(mail.length,0);
  assert.equal((await client()('password-forgot',{email:'ada@example.test'})).code,200);
  const secret = mail[0].text.match(/#token=([a-f0-9]{64})/)[1], fresh = client();
  assert.equal((await fresh('password-reset',{token:secret,password:'a-brand-new-password'})).user.role,'owner');
  assert.equal((await fresh('dashboard')).code,200);
  assert.equal((await ada('dashboard')).code,401);
  assert.equal((await ada('login',{email:'ada@example.test',password:'a-brand-new-password'})).code,200);
});

test('a removed admin is signed out, keeps their name on old entries and can be invited back',async()=>{
  const other = (await owner('admins')).admins[1];
  assert.equal((await client()('password-forgot',{email:'ada@example.test'})).code,200);
  const secret = mail.at(-1).text.match(/#token=([a-f0-9]{64})/)[1];
  assert.equal((await owner('admins',{action:'remove',id:other.id})).name,'Ada Obi');
  assert.equal((await ada('dashboard')).code,401);
  assert.equal((await ada('login',{email:'ada@example.test',password:'a-brand-new-password'})).code,401);
  assert.equal((await ada('password-reset',{token:secret,password:'a-brand-new-password'})).code,400);
  assert.equal((await owner('admins')).admins.length,1);
  assert.ok((await owner('log-book')).entries.some(entry=>entry.author==='Ada Obi'));
  assert.equal((await owner('admins',{action:'invite',name:'Ada Obi',email:'ada@example.test'})).code,201);
});

test('a manager on the staff becomes an admin at once and keeps their password',async()=>{
  const ope = client(), hire = await owner('staff-invite',{email:'ope@example.test',role:'manager'});
  assert.equal((await ope('staff-activate',{email:'ope@example.test',password:theirs,token:tokenIn(hire.link)})).code,200);
  const staffId = (await ope('session')).user.id;
  db.prepare("INSERT INTO cleaning_assignments (id,staff,room,work_date,start_time,end_time,instructions,created_by,created_at) VALUES ('ope-clean',?,'derry','2099-01-01','09:00','10:00','',?,?)")
    .run(staffId,staffId,new Date().toISOString());
  assert.equal((await ope('admins',{action:'invite',name:'Ope',email:'ope@example.test'})).code,403);
  const made = await owner('admins',{action:'invite',name:'Ope',email:'ope@example.test'});
  assert.deepEqual([made.code,made.promoted,made.name],[200,true,'Ope']);
  assert.equal((await ope('dashboard')).code,401);                    // signed out, so the next sign-in opens the admin dashboard
  assert.equal((await ope('login',{email:'ope@example.test',password:theirs})).user.role,'owner');
  const {user} = await ope('session');
  assert.deepEqual([user.name,user.main,user.staff_role],['Ope',false,null]);
  assert.equal((await ope('finance')).code,200);
  assert.equal(db.prepare("SELECT status FROM cleaning_assignments WHERE id='ope-clean'").get().status,'cancelled');
  assert.ok((await owner('staff-directory')).staff.every(member=>member.email!=='ope@example.test'));
  assert.ok((await owner('log-book')).entries.some(entry=>entry.details==='Made Ope (ope@example.test) an admin, from Manager'));
  assert.equal((await owner('admins',{action:'invite',name:'Ope',email:'ope@example.test'})).code,409);
  // Someone only invited to the staff gets an admin invitation instead.
  await owner('staff-invite',{email:'tayo@example.test',role:'housekeeping'});
  assert.equal((await owner('admins',{action:'invite',name:'Tayo',email:'tayo@example.test'})).code,201);
  assert.equal(db.prepare("SELECT role FROM accounts WHERE email='tayo@example.test'").get().role,'owner');
});
