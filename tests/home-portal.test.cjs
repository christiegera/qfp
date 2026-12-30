const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function fixture(date = '2099-04-06') {
  const forms = [];
  const properties = {
    MASTER_ID: 'fixture', ENABLE_FORM_WRITES: 'true',
    ATTENDANCE_FORM_URL: 'https://docs.google.com/forms/d/e/fixture/formResponse',
    SIGNUP_FORM_URL: 'https://docs.google.com/forms/d/e/fixture-signup/formResponse'
  };
  const tables = {
    Supervisors: [['Day', 'Group', 'Supervisor'], ['Monday', 'Private group', 'Private supervisor']],
    Signups: [['Header'], ['', 'Avery', 'Example', 'fixture@example.invalid', '215-555-0100', date, '', ''],
      ['', 'Other', 'Example', 'private@example.invalid', '', date, '', 'Cancelled']],
    Closures: [['Date', 'Holiday', 'Emailed'], ['2099-04-07', 'Weather', 'Private note']],
    Volunteers: [['Directory'], ['First Name', 'Last Name', 'Home Phone', 'Cell Phone', 'Email']]
  };
  const cache = new Map();
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: name => properties[name] }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: name => tables[name] && ({
      getDataRange: () => ({ getDisplayValues: () => tables[name] })
    }) }) },
    CacheService: { getScriptCache: () => ({ get: key => cache.get(key), put: (key, value) => cache.set(key, value), remove: key => cache.delete(key) }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (algorithm, value) => createHash(algorithm).update(value).digest(),
      base64EncodeWebSafe: value => value.toString('base64url'),
      formatDate: (value, zone) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(value)
    },
    UrlFetchApp: { fetch: (url, options) => {
      assert.ok([properties.ATTENDANCE_FORM_URL, properties.SIGNUP_FORM_URL].includes(url));
      forms.push(options.payload);
      return { getResponseCode: () => 200 };
    } }
  });
  vm.runInContext(readFileSync(join(__dirname, '../apps-script/Code.gs'), 'utf8'), context);
  return { dispatch: context.qfpDispatch_, forms, tables };
}

test('the home calendar returns counts and generic group rules', () => {
  const { dispatch } = fixture();
  const data = dispatch({ action: 'calendar' });
  assert.equal(JSON.stringify(data.signupCounts), '[["2099-04-06",1]]');
  assert.equal(JSON.stringify(data.groupSchedule), '["Monday"]');
  assert.doesNotMatch(JSON.stringify(data), /Avery|Private|@|215-555/);
  for (const action of ['csv', 'attendanceWrite', 'staffUnlock']) assert.throws(() => dispatch({ action }), /Unknown volunteer request/);
});

test('home check-in and check-out require only matching personal details', () => {
  const { dispatch, forms } = fixture();
  const request = { action: 'personalAttendance', first: 'Avery', last: 'Example', contact: 'fixture@example.invalid' };
  assert.throws(() => dispatch({ ...request, direction: 'In', contact: 'wrong@example.invalid' }), /could not match/);
  dispatch({ ...request, direction: 'In' });
  dispatch({ ...request, direction: 'Out', contact: '(215) 555-0100' });
  assert.deepEqual(forms.map(form => form['entry.1229588030']), ['In','Out']);
});

test('home refuses initials and never falls back to stale contact for a known master name', () => {
  const { dispatch, forms, tables } = fixture();
  tables.Volunteers.push(['Avery','Example','','215-555-0199','current@example.invalid']);
  tables.Signups.push(['','Avery','E.','fixture@example.invalid','215-555-0100','','','']);
  const request={action:'personalAttendance',first:'Avery',last:'Example',direction:'In'};
  assert.throws(()=>dispatch({...request,last:'E.',contact:'fixture@example.invalid'}),/full last name/);
  assert.throws(()=>dispatch({...request,contact:'fixture@example.invalid'}),/could not match/);
  dispatch({...request,contact:'current@example.invalid'});
  assert.equal(forms.length,1);
  assert.equal(forms[0]['entry.998393206'],'Example');
  assert.equal(forms[0]['entry.1969595392'],'current@example.invalid');
});
test('home rejects ambiguous master matches', () => {
  const { dispatch, forms, tables } = fixture();
  tables.Volunteers.push(['Avery','Example','','215-555-0199','one@example.invalid'],['Avery','Example','','215-555-0199','two@example.invalid']);
  assert.throws(()=>dispatch({action:'personalAttendance',first:'Avery',last:'Example',contact:'215-555-0199',direction:'In'}),/could not match/);
  assert.equal(forms.length,0);
});
test('kiosk resolves roster abbreviations and validates manual names without changing displayed labels', () => {
  const html=readFileSync(join(__dirname,'../checkin.html'),'utf8');
  // Compile all inline scripts, then run only the pure functions with synthetic directory data.
  for(const [,code] of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(code);
  const funcs=html.slice(html.indexOf('  // Only complete individual names'),html.indexOf('  function buildDirectory()'));
  const display=html.match(/  function dispName\(p\)\{[^\n]+\}/)[0];
  const c=vm.createContext({});
  vm.runInContext(funcs+'\n'+display,c);
  c.masterDirectory=[
    {first:'Alex',last:'West',email:'current@example.invalid',phone:'2155550100'},
    {first:'Alex',last:'Wong',email:'other@example.invalid',phone:'2155550199'},
    {first:'Taylor',last:'Ng',email:'taylor@example.invalid',phone:'2155550101'}
  ];
  for(const value of ['','W','W.','  W  ','1','A1']) assert.equal(c.fullSurname(value),false,value);
  for(const value of ['Ng','O’Neil','García','Smith-Jones','de la Cruz']) assert.equal(c.fullSurname(value),true,value);
  assert.equal(c.ensurePerson({first:'Alex',last:'W',email:''},true),null);
  let p=c.ensurePerson({first:'Alex',last:'W.',email:'current@example.invalid'},true);
  assert.equal(p.last,'West'); assert.equal(c.dispName(p),'Alex W.');
  p=c.ensurePerson({first:'Alex',last:'West',email:'old@example.invalid'},false);
  assert.equal(p.email,'current@example.invalid');
  p=c.ensurePerson({first:'Taylor',last:'Ng',email:''},false);
  assert.equal(p.email,'taylor@example.invalid');
  assert.equal(c.ensurePerson({first:'Taylor',last:'N'},false),null);
  assert.equal(c.ensurePerson({first:'Taylor',last:'N',email:'wrong@example.invalid'},true),null);
});

test('kiosk posts full canonical identity, including typed contact repair, never display label', () => {
  const html=readFileSync(join(__dirname,'../checkin.html'),'utf8');
  const funcs=html.slice(html.indexOf('  // Only complete individual names'),html.indexOf('  function buildDirectory()'));
  const post=html.slice(html.indexOf('  function postSignIO('),html.indexOf('  /* ===== "Sign out already?"'));
  const sent=[];
  const c=vm.createContext({FormData, fetch:(url,opts)=>{sent.push(Object.fromEntries(opts.body));return Promise.resolve();},
    CHECKIN_FORM_ACTION:'https://example.invalid/formResponse',
    CK:{first:'first',last:'last',email:'email',phone:'phone',date:'date',how:'how',action:'action',mtime:'PASTE'},
    now0:new Date(2026,11,30),keyOf:()=> '2026-12-30',isNone:v=>v==='none'});
  vm.runInContext(funcs+'\n'+post,c);
  c.masterDirectory=[{first:'Alex',last:'West',email:'current@example.invalid',phone:'2155550100'}];
  const p=c.ensurePerson({first:'Alex',last:'W.',email:'current@example.invalid'},true);
  c.postSignIO(p,'In'); c.postSignIO(p,'Out');
  c.postSignIO({first:'Alex',last:'W.'},'In');
  c.postSignIO({...p,upd:{email:'new@example.invalid',phone:''}},'In');
  assert.equal(sent.length,3);
  assert.deepEqual(sent.map(x=>[x.first,x.last,x.email,x.action]),[
    ['Alex','West','current@example.invalid','In'],
    ['Alex','West','current@example.invalid','Out'],
    ['Alex','West','new@example.invalid','In']]);
  assert.match(sent[2].how,/updated info/);
});

test('kiosk ignores immediate repeat sign-in and sign-out taps, while permitting intentional early exit', () => {
  const html=readFileSync(join(__dirname,'../checkin.html'),'utf8');
  const funcs=html.slice(html.indexOf('  // Ignore rapid repeat taps'),html.indexOf('  /* ===== remember today'));
  let clock=1000000;
  class FakeDate extends Date {
    constructor(...args){ super(...(args.length?args:[clock])); }
    static now(){ return clock; }
  }
  const writes=[], confirmations=[];
  const c=vm.createContext({
    Date:FakeDate, checkedIn:{}, uid:p=>p.first+' '+p.last, ensurePerson:p=>p,
    needsInfo:()=>false, skippedToday:()=>false, askInfo:()=>{},
    dispName:p=>p.first+' '+p.last[0]+'.', saveLocal:()=>{}, postSignIO:(p,a)=>writes.push([p.first,a]),
    showWelcome:()=>{}, fmtT:()=>'', renderAll:()=>{}, durr:()=>'', SIGNOUT_GUARD_MIN:10,
    askSignOut:(p,rec)=>confirmations.push(p.first), document:{getElementById:()=>({value:''})}
  });
  vm.runInContext(funcs,c);
  const p={first:'Alex',last:'West'}, q={first:'Taylor',last:'Ng'};
  c.signIn(p); c.signIn(p); c.doSignIn(p); c.signOut(p); c.signOut(p,true);
  assert.deepEqual(writes,[['Alex','In']]); assert.equal(confirmations.length,0);
  c.signIn(q); assert.deepEqual(writes,[['Alex','In'],['Taylor','In']]);
  clock+=5000;
  c.signOut(p); assert.deepEqual(confirmations,['Alex']); assert.equal(writes.length,2);
  c.signOut(p,true); c.signOut(p,true); c.signIn(p);
  assert.deepEqual(writes,[['Alex','In'],['Taylor','In'],['Alex','Out']]);
  clock+=5000;
  c.signIn(p); assert.deepEqual(writes.at(-1),['Alex','In']);
});
