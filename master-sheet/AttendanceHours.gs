/**
 * Master QFP Volunteer Management workbook ONLY. Do not paste into the home web app.
 * Usage in Hours!G2: =QFP_VISIT_HOURS('Volunteer Shift Sign-in'!A2:H,A2:D)
 * Returns rounded daily hours using actual completed In/Out pairs.
 * Keeps the existing CEILING policy once per volunteer/day (not once per visit).
 * Rows are read-only; this function does not alter source records or resolve aliases.
 * @customfunction
 */
function QFP_VISIT_HOURS(attendance, summary) {
  var tz='America/New_York', groups=new Map();
  function str(v){return v==null?'':String(v);}
  function dateKey(v){
    if(v && typeof v.getTime==='function' && !isNaN(v.getTime())) return Utilities.formatDate(v,tz,'yyyy-MM-dd');
    if(typeof v==='number' && isFinite(v)) return new Date(Math.floor(v-25569)*86400000).toISOString().slice(0,10);
    var text=str(v).trim(), iso=text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(iso) return text;
    var us=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    return us?us[3]+'-'+us[1].padStart(2,'0')+'-'+us[2].padStart(2,'0'):'';
  }
  function personKey(first,last,email,day){return JSON.stringify([str(first),str(last),str(email),day]);}
  function eventTime(row,day){
    var method=str(row[6]);
    if(/^manual/i.test(method)){
      var m=method.match(/(\d{1,2}):(\d{2})\s*([AP]M)\s*$/i);
      if(!m || +m[1]<1 || +m[1]>12 || +m[2]>59) return NaN;
      var hour=(+m[1]%12)+(m[3].toUpperCase()==='PM'?12:0);
      return Utilities.parseDate(day+' '+String(hour).padStart(2,'0')+':'+m[2],tz,'yyyy-MM-dd HH:mm').getTime();
    }
    var value=row[0];
    if(value && typeof value.getTime==='function') return value.getTime();
    if(typeof value==='number' && isFinite(value)){
      var wall=new Date(Math.round((value-25569)*86400000)).toISOString().replace('T',' ').replace('Z','');
      return Utilities.parseDate(wall,tz,'yyyy-MM-dd HH:mm:ss.SSS').getTime();
    }
    return NaN; // Form timestamps normally arrive as actual Date values.
  }
  attendance.forEach(function(row,index){
    var day=dateKey(row[5]), first=str(row[1]), action=str(row[7]).trim().toLowerCase();
    if(!day || !first || (action!=='in' && action!=='out')) return;
    var time=eventTime(row,day);
    if(!isFinite(time)) return;
    var key=personKey(first,row[2],row[3],day);
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push({time:time, action:action, index:index});
  });
  var totals=new Map();
  groups.forEach(function(events,key){
    events.sort(function(a,b){return a.time-b.time || a.index-b.index;});
    var open=null, duration=0;
    events.forEach(function(e){
      if(e.action==='in'){
        if(open===null) open=e.time; // repeated In does not create another visit
      } else if(open!==null && e.time>=open){
        duration+=e.time-open; // repeated Out without another In does not add time
        open=null;
      }
    });
    totals.set(key,Math.ceil(duration/3600000)); // incomplete visits contribute no time
  });
  return summary.map(function(row){
    var day=dateKey(row[3]);
    if(!str(row[0]) || !day) return [''];
    return [totals.get(personKey(row[0],row[1],row[2],day))||0];
  });
}
