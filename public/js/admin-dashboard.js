(() => {
  const $ = id => document.getElementById(id);
  let members = [], payments = [], attendance = [], dailyRevenue = {todayRevenue:0,monthRevenue:0,todayDailyAttendance:0,monthDailyAttendance:0,days:[]}, brandLogo = "", activeReceiptId = null;
  const money = n => "KSh " + Number(n || 0).toLocaleString("en-KE");
  const dateOnly = value => value ? new Date(value).toLocaleDateString("en-KE") : "—";
  const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const checkedValues = name => [...document.querySelectorAll('input[name="'+name+'"]:checked')].map(el=>el.value);
  function setCheckedValues(name, values){document.querySelectorAll('input[name="'+name+'"]').forEach(el=>{el.checked=Array.isArray(values)&&values.includes(el.value);});}
  function setChoice(name, value){document.querySelectorAll('input[name="'+name+'"]').forEach(el=>{el.checked=Boolean(value)&&el.value===value;});}
  function wireExclusivePair(name, onSelect){
    const boxes=[...document.querySelectorAll('input[name="'+name+'"]')];
    boxes.forEach(box=>box.addEventListener("change",()=>{if(box.checked){boxes.forEach(other=>{if(other!==box)other.checked=false;});if(onSelect)onSelect(box.value);}}));
  }
  const toast = message => { const el=$("toast"); el.textContent=message; el.style.display="block"; setTimeout(()=>el.style.display="none",4500); };
  // Short confirmation click after a successful attendance check-in.
  function playAttendanceClick(){
    try{
      const AudioCtx=window.AudioContext||window.webkitAudioContext;
      if(!AudioCtx)return;
      const ctx=new AudioCtx(),osc=ctx.createOscillator(),gain=ctx.createGain();
      osc.type="square";osc.frequency.setValueAtTime(1150,ctx.currentTime);
      gain.gain.setValueAtTime(0.0001,ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.10,ctx.currentTime+0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001,ctx.currentTime+0.055);
      osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+0.06);
      osc.onended=()=>ctx.close().catch(()=>{});
    }catch(_e){}
  }
  const api = async (url, options={}) => {
    const response=await fetch(url,{credentials:"same-origin",...options,headers:{"Content-Type":"application/json",...(options.headers||{})}});
    const data=await response.json().catch(()=>({}));
    if(response.status===401){location.replace("/login.html");throw new Error("Please log in again.");}
    if(!response.ok) throw new Error(data.error||"Request failed.");
    return data;
  };
  const today = new Date();
  $("todayLabel").textContent = today.toLocaleDateString("en-KE",{weekday:"long",year:"numeric",month:"long",day:"numeric"});

  function showAttendanceTab(tab){
    const tabs=["today","qr","manual","checklist","weekly","inactive","history","summary"];
    const selected=tabs.includes(tab)?tab:"today";
    document.querySelectorAll(".attendance-tab-panel").forEach(panel=>panel.classList.toggle("active",panel.id==="attendance-tab-"+selected));
    document.querySelectorAll("[data-attendance-tab]").forEach(button=>{
      const active=button.dataset.attendanceTab===selected;
      button.classList.toggle("active",active);
      button.setAttribute("aria-pressed",active?"true":"false");
    });
    if(selected==="today") refreshAttendanceOnly().catch(err=>toast(err.message));
    if(selected==="weekly") loadWeeklyAttendance().catch(err=>toast(err.message));
    if(selected==="inactive") loadInactiveMembers().catch(err=>toast(err.message));
    if(selected==="summary") loadAttendanceSummary().catch(err=>toast(err.message));
  }
  document.querySelectorAll("[data-attendance-tab]").forEach(button=>button.addEventListener("click",()=>showAttendanceTab(button.dataset.attendanceTab)));

  async function refreshAttendanceOnly(){
    attendance=await api("/api/attendance");
    renderAttendance();
  }

  let attendanceSummaryExportRows=[];
  function todayNairobiDate(){return new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});}
  async function loadAttendanceSummary(){
    const from=$("attendanceSummaryFrom"),to=$("attendanceSummaryTo");
    const today=todayNairobiDate();
    if(!from.value) from.value=today;
    if(!to.value) to.value=today;
    if(from.value>to.value) throw new Error("From date cannot be after the To date.");
    const data=await api("/api/attendance/summary?from="+encodeURIComponent(from.value)+"&to="+encodeURIComponent(to.value));
    $("summaryPeople").textContent=Number(data.totals.people||0).toLocaleString("en-KE");
    $("summaryVisits").textContent=Number(data.totals.visits||0).toLocaleString("en-KE");
    const days=Math.max(1,Math.round((Date.parse(to.value+"T00:00:00Z")-Date.parse(from.value+"T00:00:00Z"))/86400000)+1);
    $("summaryDays").textContent=days.toLocaleString("en-KE");
    $("attendanceSummaryRange").textContent="Period: "+from.value+" to "+to.value+" · All attendance records in this date range.";
    attendanceSummaryExportRows=data.members||[];
    $("attendanceSummaryBody").innerHTML=attendanceSummaryExportRows.map(row=>'<tr><td><b>'+safe(row.name)+'</b></td><td>'+safe(row.memberId)+'</td><td><b>'+Number(row.visits||0)+'</b></td><td>'+new Date(row.firstCheckIn).toLocaleString("en-KE",{timeZone:"Africa/Nairobi"})+'</td><td>'+new Date(row.lastCheckIn).toLocaleString("en-KE",{timeZone:"Africa/Nairobi"})+'</td></tr>').join("")||'<tr><td colspan="5" class="empty">No members attended during this period.</td></tr>';
  }
  $("runAttendanceSummary").addEventListener("click",()=>loadAttendanceSummary().catch(err=>toast(err.message)));
  $("attendanceSummaryToday").addEventListener("click",()=>{const today=todayNairobiDate();$("attendanceSummaryFrom").value=today;$("attendanceSummaryTo").value=today;loadAttendanceSummary().catch(err=>toast(err.message));});
  $("exportAttendanceSummary").addEventListener("click",()=>{
    const from=$("attendanceSummaryFrom").value||todayNairobiDate(),to=$("attendanceSummaryTo").value||todayNairobiDate();
    downloadCSV("digitech-attendance-summary-"+from+"-to-"+to+".csv",[["Member full name","Member ID","Total visits","First check-in","Last check-in"],...attendanceSummaryExportRows.map(row=>[row.name,row.memberId,row.visits,row.firstCheckIn,row.lastCheckIn])]);
  });

  function showPage(page){
    document.querySelectorAll(".section").forEach(el=>el.classList.toggle("active",el.id==="page-"+page));
    document.querySelectorAll("nav button").forEach(el=>el.classList.toggle("active",el.dataset.page===page));
    const titles={overview:"Dashboard overview",website:"Website visitors",members:"Member directory",weights:"Weight progress",register:"Register a member",payments:"Payments",receipts:"Receipts management centre",attendance:"Attendance",reports:"Reports"};
    $("pageTitle").textContent=titles[page]||"Dashboard";
    if(page==="register") $("mName").focus();
    if(page==="website") loadWebsiteAnalytics().catch(err=>toast(err.message));
    if(page==="weights") renderWeightTracker();
    if(page==="attendance") showAttendanceTab("today");
  }
  document.querySelectorAll("[data-page]").forEach(btn=>btn.addEventListener("click",()=>showPage(btn.dataset.page)));
  document.querySelectorAll("[data-go]").forEach(btn=>btn.addEventListener("click",()=>showPage(btn.dataset.go)));
  $("logoutBtn").addEventListener("click",async()=>{try{await api("/api/auth/logout",{method:"POST"});}catch(_){}location.replace("/login.html");});


  async function loadWebsiteAnalytics(){
    const data=await api("/api/analytics/summary");
    const n=v=>Number(v||0).toLocaleString("en-KE");
    $("siteVisitors").textContent=n(data.totals.visitors);$("siteViews").textContent=n(data.totals.views);
    $("siteVisitors24").textContent=n(data.totals.visitors24);$("siteViews24").textContent=n(data.totals.views24);
    const rows=(items,cols,empty)=>items.length?items.map(row=>"<tr>"+cols.map(k=>"<td>"+safe(row[k]??"—")+"</td>").join("")+"</tr>").join(""):'<tr><td colspan="'+cols.length+'" class="empty">'+empty+'</td></tr>';
    $("siteDays").innerHTML=rows(data.days,["day","visitors","views"],"No visits recorded yet.");
    $("sitePages").innerHTML=rows(data.pages,["page","views"],"No page views recorded yet.");
    $("siteSources").innerHTML=rows(data.sources,["source","visits"],"No referral sources recorded yet.");
    $("siteDevices").innerHTML=rows(data.devices,["device","visits"],"No device data recorded yet.");
  }
  $("refreshSiteAnalytics").addEventListener("click",()=>loadWebsiteAnalytics().then(()=>toast("Visitor statistics refreshed.")).catch(e=>toast(e.message)));
  function isExpired(m){return Boolean(m.expiresOn && new Date(m.expiresOn+"T00:00:00") < new Date(new Date().toISOString().slice(0,10)+"T00:00:00"));}
  function status(m){return isExpired(m)?"Expired":m.expiresOn?"Active":"Expiry not set";}
  function badge(m){return isExpired(m)?'<span class="badge inactive">Inactive</span>':m.expiresOn?'<span class="badge active">Active</span>':'<span class="badge warn">Not set</span>';}
  let planChart = null, revenueChart = null, weightChart = null;
  function renderCharts(){
    if(!window.Chart) return;
    // Use the same active-membership rule as the dashboard KPI: not expired,
    // including older records that do not yet have an expiry date.
    const activePlanMembers=members.filter(m=>!isExpired(m));
    const totalActivePlanMembers=activePlanMembers.length;
    const standardPlans=["Daily","Weekly","Monthly"];
    const planCounts=standardPlans.map(plan=>activePlanMembers.filter(m=>String(m.plan||"").trim().toLowerCase()===plan.toLowerCase()).length);
    const unclassifiedCount=Math.max(0,totalActivePlanMembers-planCounts.reduce((sum,count)=>sum+count,0));
    const planNames=standardPlans.slice();
    if(unclassifiedCount>0){planNames.push("Other / not set");planCounts.push(unclassifiedCount);}
    const planPercentages=planCounts.map(count=>totalActivePlanMembers?count/totalActivePlanMembers*100:0);
    const planLabels=planNames.map((name,index)=>name+" · "+planPercentages[index].toFixed(1)+"%");
    const planColours=["#F47721","#D95791","#159653","#7650B8"];
    const planCanvas=$("planChart"), revenueCanvas=$("revenueChart");
    if(planCanvas){
      if(planChart) planChart.destroy();
      planChart=new Chart(planCanvas,{
        type:"doughnut",
        data:{labels:planLabels,datasets:[{data:planCounts,backgroundColor:planColours.slice(0,planCounts.length),borderWidth:0,hoverOffset:7}]},
        options:{
          responsive:true,
          maintainAspectRatio:false,
          cutout:"62%",
          plugins:{
            legend:{position:"bottom",labels:{usePointStyle:true,padding:14}},
            tooltip:{callbacks:{label:context=>{
              const index=context.dataIndex;
              return planNames[index]+": "+planCounts[index]+" member(s) ("+planPercentages[index].toFixed(1)+"% of active members)";
            }}}
          }
        },
        plugins:[
          {id:"attendancePlanPercentLabels",afterDatasetsDraw(chart){
            const ctx=chart.ctx,meta=chart.getDatasetMeta(0);
            ctx.save();ctx.fillStyle="#fff";ctx.font="700 11px Arial";ctx.textAlign="center";ctx.textBaseline="middle";
            meta.data.forEach((arc,index)=>{
              if(planPercentages[index]<5)return;
              const point=arc.tooltipPosition();
              ctx.fillText(planPercentages[index].toFixed(1)+"%",point.x,point.y);
            });
            ctx.restore();
          }},
          {id:"attendancePlanTotal",afterDraw(chart){
            const area=chart.chartArea;if(!area)return;
            const x=(area.left+area.right)/2,y=(area.top+area.bottom)/2,ctx=chart.ctx;
            ctx.save();ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillStyle="#39434D";
            ctx.font="800 22px Arial";ctx.fillText(totalActivePlanMembers.toLocaleString("en-KE"),x,y-5);
            ctx.font="700 9px Arial";ctx.fillText("ACTIVE MEMBERS",x,y+14);ctx.restore();
          }}
        ]
      });
    }
    if(revenueCanvas){ const days=Array.isArray(dailyRevenue.days)?dailyRevenue.days:[]; const labels=days.map(d=>new Date(d.date+"T12:00:00").toLocaleDateString("en-KE",{timeZone:"Africa/Nairobi",month:"short",day:"numeric"})); if(revenueChart) revenueChart.destroy(); revenueChart=new Chart(revenueCanvas,{type:"bar",data:{labels,datasets:[{label:"Daily attendance revenue (KSh)",data:days.map(d=>Number(d.dailyIncome||0)),backgroundColor:["#F47721","#159653","#D95791","#7650B8","#E5A52B","#20A6A1","#E87945"],borderRadius:6}]},options:{responsive:true,plugins:{legend:{display:false}},scales:{y:{beginAtZero:true}}}}); }
  }
  function renderOverview(){
    $("totalMembers").textContent=members.length;
    $("activeMembers").textContent=members.filter(m=>!isExpired(m)).length;
    $("regTotal").textContent=money(members.reduce((n,m)=>n+Number(m.regFee||0),0));
    $("membershipTotal").textContent=money(members.reduce((n,m)=>n+Number(m.membershipFee||0),0));
    $("todayDailyRevenue").textContent=money(dailyRevenue.todayRevenue);
    $("todayDailyRevenueNote").textContent=Number(dailyRevenue.todayDailyAttendance||0).toLocaleString("en-KE")+" Daily-plan check-in(s) today";
    $("monthDailyRevenue").textContent=money(dailyRevenue.monthRevenue);
    $("monthDailyRevenueNote").textContent=Number(dailyRevenue.monthDailyAttendance||0).toLocaleString("en-KE")+" Daily-plan check-in(s) this month";
    const expired=members.filter(isExpired).length, noExpiry=members.filter(m=>!m.expiresOn).length, active=members.length-expired-noExpiry;
    $("statusSummary").innerHTML='<div class="actions"><span class="badge active">Active: '+active+'</span><span class="badge warn">Expiry not set: '+noExpiry+'</span><span class="badge inactive">Inactive: '+expired+'</span></div><p class="sub">Legacy records without an expiry date are shown separately in the member list.</p>';
    $("recentBody").innerHTML=members.slice(0,6).map(m=>'<tr><td>'+safe(m.name)+'</td><td>'+safe(m.id)+'</td><td>'+safe(m.phone)+'</td><td>'+safe(m.gender||"Not recorded")+'</td><td>'+safe(m.plan)+'</td><td>'+dateOnly(m.regDate)+'</td></tr>').join("")||'<tr><td colspan="5" class="empty">No members registered yet.</td></tr>';
    $("rMembers").textContent=members.length;
    $("rReg").textContent=money(members.reduce((n,m)=>n+Number(m.regFee||0),0));
    $("rMembership").textContent=money(members.reduce((n,m)=>n+Number(m.membershipFee||0),0));
    $("rPayments").textContent=money(payments.reduce((n,p)=>n+Number(p.amount||0),0));
    renderTodayAttendanceOverview();
    renderCharts();
  }
  function renderTodayAttendanceOverview(){
    const today=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
    const rows=attendance.filter(a=>a.checkIn&&new Date(a.checkIn).toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"})===today).sort((a,b)=>new Date(b.checkIn)-new Date(a.checkIn));
    $("overviewAttendanceDate").textContent="Today · "+new Date().toLocaleDateString("en-KE",{timeZone:"Africa/Nairobi",weekday:"long",day:"numeric",month:"long",year:"numeric"});
    $("overviewTodayCheckins").textContent=rows.length.toLocaleString("en-KE");
    $("overviewTodayAttendanceBody").innerHTML=rows.map(a=>'<tr><td><b>'+safe(a.name)+'</b></td><td>'+safe(a.memberId)+'</td><td>'+new Date(a.checkIn).toLocaleTimeString("en-KE",{timeZone:"Africa/Nairobi",hour:"2-digit",minute:"2-digit"})+'</td><td>'+safe(a.checkInMethod==="member_qr"?"Member QR":a.checkInMethod==="legacy"?"Previous record":"Admin / Manual")+'</td></tr>').join("")||'<tr><td colspan="4" class="empty">No members have checked in today yet.</td></tr>';
  }
  function renderMembers(){
    const q=$("memberSearch").value.trim().toLowerCase(), filter=$("statusFilter").value;
    const rows=members.filter(m=>{
      const match=[m.name,m.id,m.phone].some(v=>String(v||"").toLowerCase().includes(q));
      return match && (!filter || (filter==="expired"?isExpired(m):!isExpired(m)));
    });
    $("membersBody").innerHTML=rows.map((m,index)=>'<tr><td class="member-row-number">'+(index+1)+'</td><td>'+safe(m.name)+'</td><td>'+safe(m.id)+'</td><td>'+safe(m.phone)+'</td><td>'+safe(m.gender||"Not recorded")+'</td><td>'+safe(m.plan)+'</td><td>'+safe(m.weight)+' kg</td><td>'+dateOnly(m.expiresOn)+'</td><td>'+badge(m)+'</td><td><div class="actions"><button class="secondary edit-member" data-id="'+safe(m.id)+'">Edit</button><button class="danger delete-member" data-id="'+safe(m.id)+'">Delete</button></div></td></tr>').join("")||'<tr><td colspan="10" class="empty">No matching members.</td></tr>';
    $("membersBody").querySelectorAll(".edit-member").forEach(b=>b.addEventListener("click",()=>openEdit(b.dataset.id)));
    $("membersBody").querySelectorAll(".delete-member").forEach(b=>b.addEventListener("click",()=>deleteMember(b.dataset.id)));
  }
  function weightHistory(member){
    return (Array.isArray(member.weights)?member.weights:[]).map(item=>({date:String(item.date||""),weight:Number(item.weight)})).filter(item=>/^\d{4}-\d{2}-\d{2}$/.test(item.date)&&Number.isFinite(item.weight)&&item.weight>0).sort((a,b)=>a.date.localeCompare(b.date));
  }
  function weightStats(member){
    const history=weightHistory(member),first=history[0]||null,latest=history[history.length-1]||null;
    return {history,first,latest,current:latest?latest.weight:Number(member.weight||0),change:first&&latest?first.weight-latest.weight:null};
  }
  function renderWeightTracker(){
    if(!$("weightProgressBody"))return;
    const oldMember=$("wMember").value,oldChart=$("weightChartMember").value;
    const options='<option value="">Select member</option>'+members.map(m=>'<option value="'+safe(m.id)+'">'+safe(m.name)+' — '+safe(m.id)+'</option>').join("");
    $("wMember").innerHTML=options;$("weightChartMember").innerHTML=options;
    if(members.some(m=>m.id===oldMember))$("wMember").value=oldMember;
    const lossMembers=members.filter(m=>(m.fitnessGoals||[]).includes("Weight loss"));
    const tracked=members.filter(m=>weightHistory(m).length>0);
    const netChange=lossMembers.reduce((sum,m)=>{const s=weightStats(m);return sum+(s.change===null?0:s.change);},0);
    $("weightLossMembers").textContent=lossMembers.length;$("weightTrackedMembers").textContent=tracked.length;$("weightLostTotal").textContent=netChange>0?netChange.toFixed(1)+" kg lost":netChange<0?Math.abs(netChange).toFixed(1)+" kg gained":"0.0 kg";
    const q=$("weightSearch").value.trim().toLowerCase(),filter=$("weightGoalFilter").value;
    const rows=members.filter(m=>(filter==="all"||(filter==="loss"&&(m.fitnessGoals||[]).includes("Weight loss")))&&[m.name,m.id].some(v=>String(v||"").toLowerCase().includes(q)));
    $("weightProgressBody").innerHTML=rows.map(m=>{
      const s=weightStats(m),isLoss=(m.fitnessGoals||[]).includes("Weight loss");
      const change=s.change===null?'<span class="badge warn">No history</span>':s.history.length<2?'<span class="badge warn">Baseline set</span>':s.change>0?'<span class="badge weight-good">↓ '+s.change.toFixed(1)+' kg lost</span>':s.change<0?'<span class="badge weight-warn">↑ '+Math.abs(s.change).toFixed(1)+' kg</span>':'<span class="badge">No change</span>';
      const goal=isLoss?'<span class="badge weight-loss-goal">Weight loss</span>':safe((m.fitnessGoals||[]).join(", ")||"Not specified");
      return '<tr><td><b>'+safe(m.name)+'</b><br><small>'+safe(m.id)+'</small></td><td>'+goal+'</td><td>'+(s.first?s.first.weight.toFixed(1)+" kg":"—")+'</td><td>'+s.current.toFixed(1)+' kg</td><td>'+change+'</td><td>'+s.history.length+'</td><td>'+(s.latest?dateOnly(s.latest.date):"—")+'</td><td><button class="secondary view-weight" data-id="'+safe(m.id)+'">View chart</button></td></tr>';
    }).join("")||'<tr><td colspan="8" class="empty">No matching members.</td></tr>';
    $("weightProgressBody").querySelectorAll(".view-weight").forEach(b=>b.addEventListener("click",()=>{$("weightChartMember").value=b.dataset.id;renderWeightChart(b.dataset.id);}));
    if(oldChart&&members.some(m=>m.id===oldChart))$("weightChartMember").value=oldChart;
    else if(lossMembers.length)$("weightChartMember").value=lossMembers[0].id;
    else if(members.length)$("weightChartMember").value=members[0].id;
    renderWeightChart($("weightChartMember").value);
  }
  function renderWeightChart(memberId){
    const member=members.find(m=>m.id===memberId),note=$("weightChartNote"),canvas=$("weightChart");
    if(!member){note.textContent="Choose a member with recorded measurements to view their progress chart.";if(weightChart){weightChart.destroy();weightChart=null;}return;}
    const history=weightHistory(member);
    if(!history.length){note.textContent=member.name+" has no weight history yet. Record the first measurement above to establish a baseline.";if(weightChart){weightChart.destroy();weightChart=null;}return;}
    note.textContent=member.name+" · "+(member.fitnessGoals||[]).join(", ")+" · "+history.length+" recorded measurement(s).";
    if(!window.Chart)return;if(weightChart)weightChart.destroy();
    weightChart=new Chart(canvas,{type:"line",data:{labels:history.map(x=>dateOnly(x.date)),datasets:[{label:"Weight (kg)",data:history.map(x=>x.weight),borderColor:"#F47721",backgroundColor:"rgba(244,119,33,.14)",pointBackgroundColor:"#123B70",pointBorderColor:"#fff",pointRadius:5,fill:true,tension:.3,borderWidth:3}]},options:{responsive:true,plugins:{legend:{display:false},tooltip:{callbacks:{label:ctx=>ctx.parsed.y.toFixed(1)+" kg"}}},scales:{y:{title:{display:true,text:"Weight (kg)"},beginAtZero:false},x:{title:{display:true,text:"Measurement date"}}}}});
  }
  function populateMemberSelects(){
    const opts='<option value="">Select member</option>'+members.map(m=>'<option value="'+safe(m.id)+'">'+safe(m.name)+' — '+safe(m.id)+'</option>').join("");
    $("pMember").innerHTML=opts;$("aMember").innerHTML=opts;
  }
  function renderReceipts(){
    const q=($("receiptSearch")?.value||"").trim().toLowerCase(),type=$("receiptTypeFilter")?.value||"",mode=$("receiptModeFilter")?.value||"";
    const rows=payments.filter(p=>(!type||p.paymentType===type)&&(!mode||p.method===mode)&&[p.name,p.receiptName,p.memberId,String(p.id).padStart(5,"0"),"DG-"+String(p.id).padStart(6,"0")].some(v=>String(v||"").toLowerCase().includes(q)));
    $("receiptsBody").innerHTML=rows.map(p=>'<tr><td><b>'+String(p.id).padStart(5,"0")+'</b></td><td>'+dateOnly(p.paidAt)+'</td><td>'+safe(p.receiptName||p.name)+'</td><td>'+safe(p.description||receiptDescription(p))+'</td><td>'+safe(p.method)+'</td><td>'+money(p.receiptAmount??p.amount)+'</td><td><div class="actions"><button class="primary open-receipt" data-id="'+safe(p.id)+'">Preview / Edit</button><button class="secondary quick-receipt" data-id="'+safe(p.id)+'">Download</button></div></td></tr>').join("")||'<tr><td colspan="7" class="empty">No matching receipts found.</td></tr>';
    $("receiptsBody").querySelectorAll(".open-receipt").forEach(b=>b.addEventListener("click",()=>openReceiptEditor(b.dataset.id)));
    $("receiptsBody").querySelectorAll(".quick-receipt").forEach(b=>b.addEventListener("click",()=>openReceiptEditor(b.dataset.id,true)));
  }
  function renderPayments(){
    $("paymentTotal").textContent=money(payments.reduce((n,p)=>n+Number(p.amount||0),0));
    $("paymentCount").textContent=payments.length+" transactions";
    $("paymentsBody").innerHTML=payments.map(p=>'<tr><td>'+dateOnly(p.paidAt)+'</td><td>'+safe(p.name)+'</td><td>'+safe(p.paymentType==="membership"?"Session Charges":p.paymentType)+'</td><td>'+(p.periodStartDate&&p.periodEndDate?dateOnly(p.periodStartDate)+" – "+dateOnly(p.periodEndDate):safe(p.subscriptionMonth||"—"))+'</td><td>'+safe(p.method)+'</td><td>'+money(p.amount)+'</td><td>'+safe(p.reference||"—")+'</td><td><button class="secondary download-receipt" data-id="'+safe(p.id)+'">Download</button> <button class="secondary edit-payment" data-id="'+safe(p.id)+'">Edit</button></td></tr>').join("")||'<tr><td colspan="8" class="empty">No payments recorded yet.</td></tr>';
    renderReceipts();
    $("paymentsBody").querySelectorAll(".edit-payment").forEach(b=>b.addEventListener("click",()=>editPayment(b.dataset.id)));
    $("paymentsBody").querySelectorAll(".download-receipt").forEach(b=>b.addEventListener("click",()=>{const p=payments.find(x=>String(x.id)===b.dataset.id);if(p)downloadReceipt(p);}));
  }
  function openReceiptEditor(id,downloadAfter=false){
    const p=payments.find(x=>String(x.id)===String(id));if(!p)return;
    if(downloadAfter){downloadReceipt(p);return;}
    activeReceiptId=String(p.id);$("rNumber").value=String(p.id).padStart(5,"0");
    $("rDate").value=String(p.receiptPaidAt||p.paidAt||"").slice(0,10);$("rName").value=p.receiptName||p.name||"";
    const receiptMethod=p.receiptMethod||p.method;
    $("rMethod").value=/m-?pesa/i.test(receiptMethod)?"M-Pesa":/paybill/i.test(receiptMethod)?"Paybill":"Cash";
    $("rAmount").value=Number(p.receiptAmount??p.amount??0).toFixed(2);$("rDescription").value=p.description||receiptDescription(p);
    $("receiptEditStatus").textContent="The paid-stamp date uses the saved receipt payment date.";
    $("receiptModal").classList.remove("hidden");
  }
  async function saveReceiptDetails(){
    const p=payments.find(x=>String(x.id)===activeReceiptId);if(!p)return false;
    const receiptName=$("rName").value.trim(),description=$("rDescription").value.trim(),paidAt=$("rDate").value,method=$("rMethod").value,receiptAmount=Number($("rAmount").value);
    if(!receiptName||!description||!paidAt||!Number.isFinite(receiptAmount)||receiptAmount<=0){toast("Enter a valid receipt amount, customer name, payment date and description.");return false;}
    try{
      await api("/api/payments/"+encodeURIComponent(activeReceiptId)+"/receipt",{method:"PUT",body:JSON.stringify({receiptName,description,receiptAmount,receiptMethod:method,receiptPaidAt:paidAt})});
      p.receiptName=receiptName;p.description=description;p.receiptAmount=receiptAmount;p.receiptMethod=method;p.receiptPaidAt=paidAt;
      renderPayments();$("receiptEditStatus").textContent="Saved. The updated receipt is ready.";toast("Receipt details saved.");return true;
    }catch(err){toast(err.message);return false;}
  }
  $("closeReceipt").addEventListener("click",()=>$("receiptModal").classList.add("hidden"));
  $("saveReceipt").addEventListener("click",saveReceiptDetails);
  $("downloadEditedReceipt").addEventListener("click",async()=>{
    const saved=await saveReceiptDetails();if(!saved)return;
    const p=payments.find(x=>String(x.id)===activeReceiptId);if(p)await downloadReceipt(p);
  });
  ["receiptSearch","receiptTypeFilter","receiptModeFilter"].forEach(id=>$(id).addEventListener(id==="receiptSearch"?"input":"change",renderReceipts));
  let weeklyAttendanceReport = null;
  function weeklyDays(){
    const start=String(weeklyAttendanceReport?.weekStart||"").slice(0,10);
    if(!start)return [];
    const [y,m,d]=start.split("-").map(Number);
    const base=new Date(y,m-1,d,12,0,0);
    return Array.from({length:7},(_,i)=>{const date=new Date(base);date.setDate(base.getDate()+i);return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");});
  }
  function renderWeeklyAttendance(){
    if(!weeklyAttendanceReport)return;
    const query=String($("weeklyAttendanceSearch").value||"").trim().toLowerCase();
    const allRows=weeklyAttendanceReport.members||[];
    const rows=allRows.filter(row=>!query||String(row.name||"").toLowerCase().includes(query)||String(row.memberId||"").toLowerCase().includes(query));
    $("weeklyMemberCount").textContent=rows.length;
    $("weeklyVisitTotal").textContent=rows.reduce((sum,row)=>sum+Number(row.visits||0),0);
    $("weeklyAttendanceRange").textContent=weeklyAttendanceReport.weekStart?"Week: "+dateOnly(weeklyAttendanceReport.weekStart)+" to "+dateOnly(weeklyAttendanceReport.weekEnd)+" · "+rows.length+" matching member(s)": "No weekly attendance data available.";
    const days=weeklyDays();
    $("weeklyAttendanceBody").innerHTML=rows.map(row=>{
      const attended=new Set((row.attendanceDates||[]).map(value=>String(value).slice(0,10)));
      const cells=days.map(day=>attended.has(day)?'<td style="text-align:center;color:#16834a;font-weight:900">✓</td>':'<td style="text-align:center;color:#a1a7b2">—</td>').join("");
      const count=Number(row.visits||0),cls=count>=5?"good":count>=3?"":"warn";
      return '<tr><td><b>'+safe(row.name)+'</b></td><td>'+safe(row.memberId)+'</td><td>'+safe(row.plan)+'</td>'+cells+'<td><strong>'+count+'</strong> / 7</td><td><span class="badge '+cls+'">'+safe(row.remark)+'</span></td><td><div class="actions"><button class="secondary member-week-print" data-id="'+safe(row.memberId)+'" type="button">Print</button><button class="secondary member-week-download" data-id="'+safe(row.memberId)+'" type="button">Download</button></div></td></tr>';
    }).join("")||'<tr><td colspan="12" class="empty">No matching members found.</td></tr>';
  }
  function individualWeeklyRows(memberId){\n    const row=(weeklyAttendanceReport?.members||[]).find(item=>String(item.memberId)===String(memberId));\n    if(!row)return null;\n    const days=weeklyDays(),attended=new Set((row.attendanceDates||[]).map(value=>String(value).slice(0,10)));\n    return {row,days,attended};\n  }\n  function downloadMemberWeekly(memberId){\n    const data=individualWeeklyRows(memberId);if(!data)return;\n    const {row,days,attended}=data;\n    const rows=[["DigiTech Fitness & Wellness Gym - Individual Weekly Attendance"],["Member",row.name],["Member ID",row.memberId],["Plan",row.plan],["Week",weeklyAttendanceReport.weekStart+" to "+weeklyAttendanceReport.weekEnd],[],["Day","Date","Attendance"],...days.map((day,i)=>[["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][i],day,attended.has(day)?"Present":"Absent"]),[],["Total days attended",row.visits],["Remarks",row.remark]];\n    downloadCSV("DigiTech-Weekly-Attendance-"+String(row.memberId).replace(/[^a-z0-9_-]/gi,"_")+".csv",rows);\n  }\n  function printMemberWeekly(memberId){\n    const data=individualWeeklyRows(memberId);if(!data)return;\n    const {row,days,attended}=data,escapeHtml=value=>String(value??"").replace(/[&<>"\x27]/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;","\\\"":"&quot;","\x27":"&#39;"}[char]));\n    const names=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];\n    const body=days.map((day,i)=>"<tr><td>"+names[i]+"</td><td>"+escapeHtml(day)+"</td><td>"+(attended.has(day)?"Present":"Absent")+"</td></tr>").join("");\n    const doc="<!doctype html><html><head><meta charset=\"utf-8\"><title>Weekly attendance - "+escapeHtml(row.name)+"</title><style>body{font-family:Arial,sans-serif;padding:28px;color:#263244}h1{color:#f47721}table{width:100%;border-collapse:collapse;margin-top:18px}th,td{border:1px solid #bbc3ce;padding:10px;text-align:left}th{background:#f47721;color:#fff}.summary{margin-top:18px;padding:12px;background:#f5f8fb}</style></head><body><h1>DigiTech Fitness &amp; Wellness Gym</h1><h2>Individual Weekly Attendance Report</h2><p><b>Member:</b> "+escapeHtml(row.name)+"<br><b>Member ID:</b> "+escapeHtml(row.memberId)+"<br><b>Plan:</b> "+escapeHtml(row.plan)+"<br><b>Week:</b> "+escapeHtml(weeklyAttendanceReport.weekStart)+" to "+escapeHtml(weeklyAttendanceReport.weekEnd)+"</p><table><thead><tr><th>Day</th><th>Date</th><th>Attendance</th></tr></thead><tbody>"+body+"</tbody></table><div class=\"summary\"><b>Total days attended:</b> "+Number(row.visits||0)+" / 7<br><b>Remarks:</b> "+escapeHtml(row.remark)+"</div><script>window.onload=()=>window.print()<\\/script></body></html>";\n    const win=window.open("","_blank");if(!win){toast("Allow pop-ups to print or save as PDF.");return;}win.document.write(doc);win.document.close();\n  }\n  async function loadWeeklyAttendance(){
    const selected=$("attendanceWeekStart").value;
    weeklyAttendanceReport=await api("/api/attendance/weekly"+(selected?"?weekStart="+encodeURIComponent(selected):""));
    renderWeeklyAttendance();
  }
  function weeklyExportRows(){
    const days=weeklyDays(),query=String($("weeklyAttendanceSearch").value||"").trim().toLowerCase();
    const rows=(weeklyAttendanceReport?.members||[]).filter(row=>!query||String(row.name||"").toLowerCase().includes(query)||String(row.memberId||"").toLowerCase().includes(query));
    return [["Week starting",weeklyAttendanceReport?.weekStart||""],["Week ending",weeklyAttendanceReport?.weekEnd||""],[],["Member","Member ID","Plan",...days.map((day,i)=>["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][i]+" "+day),"Days attended","Remarks"],...rows.map(row=>{const attended=new Set((row.attendanceDates||[]).map(value=>String(value).slice(0,10)));return [row.name,row.memberId,row.plan,...days.map(day=>attended.has(day)?"Present":"Absent"),row.visits,row.remark];})];
  }
  function printWeeklyAttendance(){
    if(!weeklyAttendanceReport){toast("Load a weekly report first.");return;}
    const rows=weeklyExportRows();
    const escapeHtml=value=>String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
    const html='<!doctype html><html><head><meta charset="utf-8"><title>DigiTech Weekly Attendance</title><style>body{font-family:Arial,sans-serif;padding:22px;color:#253044}h1{color:#f47721}p{color:#596273}table{border-collapse:collapse;width:100%;font-size:11px}th,td{border:1px solid #bfc6d1;padding:8px;text-align:left}th{background:#f47721;color:white}tr:nth-child(even){background:#f5f8fb}@media print{button{display:none}}</style></head><body><h1>DigiTech Fitness &amp; Wellness Gym</h1><h2>Weekly Attendance Report</h2><p>Week: '+escapeHtml(weeklyAttendanceReport.weekStart)+' to '+escapeHtml(weeklyAttendanceReport.weekEnd)+'</p><table><thead><tr>'+rows[3].map(cell=>'<th>'+escapeHtml(cell)+'</th>').join("")+'</tr></thead><tbody>'+rows.slice(4).map(row=>'<tr>'+row.map(cell=>'<td>'+escapeHtml(cell)+'</td>').join("")+'</tr>').join("")+'</tbody></table><p>✓ indicates attendance recorded. Generated from the gym attendance register.</p><script>window.onload=()=>window.print()<\/script></body></html>';
    const win=window.open("","_blank");if(!win){toast("Allow pop-ups to print or save as PDF.");return;}win.document.write(html);win.document.close();
  }

  let inactiveMembers = [];
  function renderInactiveMembers(){
    const body=$("inactiveMembersBody");
    if(!body)return;
    const eligible=inactiveMembers.filter(m=>!m.sentThisMonth);
    $("inactiveFollowupSummary").textContent=inactiveMembers.length+" member(s) meet this inactivity threshold · "+eligible.length+" eligible for an SMS this month.";
    $("selectAllInactive").checked=false;
    body.innerHTML=inactiveMembers.map(m=>{
      const last=m.lastAttendanceDate?dateOnly(m.lastAttendanceDate):"Never attended";
      const sms=m.lastSmsAt?dateOnly(m.lastSmsAt)+" · "+String(m.lastSmsStatus||"").toUpperCase():"Not sent";
      return '<tr><td><input type="checkbox" class="inactive-pick" value="'+safe(m.memberId)+'" '+(m.sentThisMonth?'disabled':'')+'></td><td><b>'+safe(m.name)+'</b><br><small>'+safe(m.memberId)+'</small></td><td>'+safe(m.phone)+'</td><td>'+last+'</td><td><span class="badge warn">'+Number(m.daysInactive||0)+' days</span></td><td>'+safe(sms)+(m.sentThisMonth?'<br><span class="badge">Sent this month</span>':'')+'</td><td><button class="secondary send-one-inactive" data-id="'+safe(m.memberId)+'" '+(m.sentThisMonth?'disabled':'')+'>Send SMS</button></td></tr>';
    }).join("")||'<tr><td colspan="7" class="empty">No members meet this inactivity threshold.</td></tr>';
    body.querySelectorAll(".send-one-inactive").forEach(button=>button.addEventListener("click",()=>sendInactiveSms([button.dataset.id])));
  }
  async function loadInactiveMembers(){
    const minDays=Number($("inactiveDaysFilter").value||7);
    $("inactiveFollowupSummary").textContent="Loading…";
    const data=await api("/api/inactive-members?minDays="+minDays);
    inactiveMembers=data.members||[];
    renderInactiveMembers();
  }
  async function sendInactiveSms(ids){
    if(!ids.length){toast("Select at least one eligible member.");return;}
    const message=$("inactiveSmsMessage").value.trim();
    if(!message){toast("Enter the SMS message first.");return;}
    if(!confirm("Send this follow-up SMS to "+ids.length+" selected member(s)? The monthly limit will be enforced."))return;
    const button=$("sendInactiveSelected");if(button)button.disabled=true;
    try{
      const result=await api("/api/inactive-members/send",{method:"POST",body:JSON.stringify({memberIds:ids,message})});
      const firstFailure=(result.results||[]).find(row=>row.status==="failed");
      toast("EgoSMS: "+result.submitted+" submitted, "+result.failed+" failed, "+result.skipped+" skipped."+(firstFailure?" First error: "+firstFailure.message:""));
      await loadInactiveMembers();
    }catch(error){toast(error.message);}
    finally{if(button)button.disabled=false;}
  }
  async function runEgoSmsTest(){
    const phone=$("egosmsTestPhone").value.trim();
    if(!phone){toast("Enter your own phone number first.");$("egosmsTestPhone").focus();return;}
    if(!confirm("Send one real test SMS to "+phone+"? EgoSMS may deduct the SMS cost from your balance."))return;
    const button=$("egosmsTestButton"),status=$("egosmsTestStatus");
    button.disabled=true;status.textContent="Contacting EgoSMS…";
    try{
      const result=await api("/api/egosms/test",{method:"POST",body:JSON.stringify({phone})});
      status.textContent=result.message+(result.reference?" Reference: "+result.reference:"");
      toast("EgoSMS accepted the test SMS. Check your phone.");
    }catch(error){
      status.textContent="Test failed: "+error.message;
      toast("EgoSMS test failed: "+error.message);
    }finally{button.disabled=false;}
  }
  async function loadInactiveSmsHistory(){
    const rows=await api("/api/inactive-members/sms-history");
    $("inactiveSmsHistoryBody").innerHTML=rows.map(row=>'<tr><td>'+dateOnly(row.sentAt)+'</td><td>'+safe(row.name)+'<br><small>'+safe(row.memberId)+'</small></td><td>'+safe(row.phone)+'</td><td><span class="badge '+(row.status==="failed"||row.status==="undelivered"?"expired":row.status==="submitted"?"warn":"")+'">'+safe(row.status)+'</span><br><small title="'+safe(row.providerResponse||"")+'">'+(row.status==="failed"||row.status==="undelivered"?"View provider response":"")+'</small></td><td>'+dateOnly(row.deliveryStatusAt)+'</td><td>'+safe(row.providerReference||"—")+'</td></tr>').join("")||'<tr><td colspan="6" class="empty">No reactivation SMS history yet.</td></tr>';
    $("inactiveSmsHistory").classList.remove("hidden");
  }

  function renderAttendance(){
    const todayKey=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
    const todayRows=attendance.filter(a=>new Date(a.checkIn).toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"})===todayKey)
      .sort((a,b)=>new Date(b.checkIn)-new Date(a.checkIn));
    const present=new Set(todayRows.map(a=>a.memberId));
    const isQr=a=>["qr_card","member_qr"].includes(String(a.checkInMethod||""));
    const methodLabel=a=>a.checkInMethod==="qr_card"?"QR member card":a.checkInMethod==="member_qr"?"Permanent QR":a.checkInMethod==="member_portal"?"Member app":a.checkInMethod==="manual"?"Manual":a.checkInMethod==="bulk"?"Bulk manual":"Earlier record";
    const timeLabel=value=>new Date(value).toLocaleTimeString("en-KE",{timeZone:"Africa/Nairobi",hour:"2-digit",minute:"2-digit"});
    const qrRows=todayRows.filter(isQr);
    $("todayAttendance").textContent=todayRows.length;
    $("todayQrAttendance").textContent=qrRows.length;
    $("todayManualAttendance").textContent=todayRows.length-qrRows.length;
    $("todayAttendanceBody").innerHTML=todayRows.map(a=>'<tr><td><b>'+timeLabel(a.checkIn)+'</b></td><td><b>'+safe(a.name)+'</b></td><td>'+safe(a.memberId)+'</td><td><span class="attendance-method '+(isQr(a)?"qr":a.checkInMethod==="legacy"?"old":"manual")+'">'+(isQr(a)?"▦ ":"")+safe(methodLabel(a))+'</span></td><td>'+(a.checkOut?'<span class="badge warn">Checked out</span>':'<span class="badge active">Checked in</span>')+'</td></tr>').join("")||'<tr><td colspan="5" class="empty">No one has checked in today yet.</td></tr>';
    $("attendanceBody").innerHTML=attendance.map(a=>'<tr><td>'+dateOnly(a.checkIn)+'</td><td>'+safe(a.name)+'</td><td>'+safe(a.memberId)+'</td><td>'+timeLabel(a.checkIn)+'</td><td>'+(a.checkOut?timeLabel(a.checkOut):'<span class="badge warn">Still in</span>')+'</td><td><span class="attendance-method '+(isQr(a)?"qr":a.checkInMethod==="legacy"?"old":"manual")+'">'+safe(methodLabel(a))+'</span></td></tr>').join("")||'<tr><td colspan="6" class="empty">No attendance records yet.</td></tr>';
    const latestQr=qrRows[0];
    if(latestQr&&$("qrLastCheckin")) $("qrLastCheckin").textContent="Latest QR check-in: "+latestQr.name+" ("+latestQr.memberId+") · "+timeLabel(latestQr.checkIn)+".";
    else if($("qrLastCheckin")) $("qrLastCheckin").textContent="No QR check-in recorded today yet.";
    if($("attendanceLastUpdated")) $("attendanceLastUpdated").textContent="Last updated: "+new Date().toLocaleTimeString("en-KE",{timeZone:"Africa/Nairobi",hour:"2-digit",minute:"2-digit",second:"2-digit"})+" · refreshes automatically every 5 seconds.";
    const q=($("attendanceSearch")?.value||"").trim().toLowerCase();
    const visible=members.filter(m=>[m.name,m.id].some(v=>String(v||"").toLowerCase().includes(q)));
    $("attendanceChecklistBody").innerHTML=visible.map(m=>'<tr><td><input type="checkbox" class="attendance-pick" value="'+safe(m.id)+'" '+(present.has(m.id)?'disabled':'')+'></td><td>'+safe(m.name)+'</td><td>'+safe(m.id)+'</td><td>'+safe(m.plan)+'</td><td>'+(present.has(m.id)?'<span class="badge active">Present</span>':'<span class="badge warn">Not marked</span>')+'</td></tr>').join("")||'<tr><td colspan="5" class="empty">No matching members.</td></tr>';
  }
  function amountInWords(value){
    const n=Math.round(Number(value||0)*100)/100, whole=Math.floor(n), cents=Math.round((n-whole)*100);
    const ones=["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"], tens=["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
    function part(v){let a=[];if(v>=100){a.push(ones[Math.floor(v/100)]+" Hundred");v%=100;}if(v>=20){a.push(tens[Math.floor(v/10)]+(v%10?" "+ones[v%10]:""));}else if(v>0)a.push(ones[v]);return a.join(" ");}
    function words(v){if(!v)return "Zero";let a=[];for(const [size,label] of [[1000000000,"Billion"],[1000000,"Million"],[1000,"Thousand"],[1,""]])if(v>=size){const q=Math.floor(v/size);a.push(part(q)+(label?" "+label:""));v%=size;}return a.join(" ");}
    return words(whole)+" Kenya Shillings"+(cents?" and "+words(cents)+" Cents":"")+" Only";
  }
  function receiptDescription(p){
    if(p.description)return String(p.description);
    if(p.paymentType==="registration")return "Gym registration fee";
    if(p.paymentType==="membership"&&String(p.planAtPayment||"").toLowerCase()==="weekly")return "Weekly subscription";
    if(p.paymentType==="membership"&&String(p.planAtPayment||"").toLowerCase()==="daily")return "Daily subscription";
    if(p.paymentType==="membership"&&String(p.planAtPayment||"").toLowerCase()==="monthly"&& !p.subscriptionMonth)return "Monthly subscription";
    if(p.paymentType==="membership"&&p.subscriptionMonth){const d=new Date(p.subscriptionMonth+"-01T00:00:00");return "Gym subscription for the month of "+d.toLocaleDateString("en-KE",{month:"long",year:"numeric"});}
    if(p.paymentType==="membership"&&p.periodStartDate&&p.periodEndDate)return "Gym subscription from "+dateOnly(p.periodStartDate)+" to "+dateOnly(p.periodEndDate);
    return p.paymentType==="membership"?"Gym subscription":"Other gym payment";
  }
  async function downloadReceipt(p){
    if(!brandLogo) await loadReceiptBranding();
    if(!window.jspdf||!window.jspdf.jsPDF){toast("Receipt PDF tool is still loading. Refresh and try again.");return;}
    const {jsPDF}=window.jspdf,doc=new jsPDF({unit:"mm",format:"a6",orientation:"portrait"});
    const W=105,amount=Math.max(0,Number(p.receiptAmount??p.amount??0)),method=String(p.receiptMethod||p.method||"Cash");
    const paidAt=String(p.receiptPaidAt||p.paidAt||new Date().toISOString().slice(0,10)).slice(0,10);
    const dateObj=v=>new Date(v+"T12:00:00");
    const dateNumeric=v=>{const d=dateObj(v);return isNaN(d)?"—":[String(d.getDate()).padStart(2,"0"),String(d.getMonth()+1).padStart(2,"0"),d.getFullYear()].join("/")};
    const dateStamp=v=>{const d=dateObj(v);return isNaN(d)?"—":d.toLocaleDateString("en-KE",{timeZone:"Africa/Nairobi",day:"2-digit",month:"short",year:"numeric"}).toUpperCase()};
    const money=n=>Number(n||0).toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
    const rawId=String(p.receiptNumber||p.id||"").replace(/^DG-/i,"");
    const receiptNo=/^[0-9]+$/.test(rawId)?rawId.padStart(5,"0"):("DG-"+rawId.slice(-8).toUpperCase());
    const customerName=String(p.receiptName||p.name||"—").trim();
    const rawLines=String(p.description||receiptDescription(p)||"").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    const items=rawLines.slice(0,7).map(line=>{
      const a=line.split("|").map(s=>s.trim());
      if(a.length>=3&&a[0]&&Number.isFinite(Number(a[a.length-2]))&&Number.isFinite(Number(a[a.length-1])))
        return{description:a.slice(0,-2).join(" | "),qty:Number(a[a.length-2]),amount:Number(a[a.length-1]),hasAmount:true};
      return{description:line,qty:1,amount:null,hasAmount:false};
    });
    const itemized=items.length>0&&items.every(x=>x.hasAmount);
    const subtotal=itemized?items.reduce((n,x)=>n+x.amount,0):amount;
    const orange=[239,91,25],green=[19,74,45],ink=[24,39,62],muted=[92,101,110];
    const line=(x1,y1,x2,y2,color=green,width=0.22)=>{doc.setDrawColor(...color);doc.setLineWidth(width);doc.line(x1,y1,x2,y2);};
    const fit=(value,maxWidth,startSize,minSize=5.0)=>{let size=startSize;doc.setFontSize(size);while(size>minSize&&doc.getTextWidth(String(value))>maxWidth){size-=0.2;doc.setFontSize(size);}return size;};
    // Clean vector master: every field is generated from the saved payment record.
    doc.setFillColor(255,255,255);doc.rect(0,0,105,148,"F");
    doc.setDrawColor(...green);doc.setLineWidth(0.7);doc.rect(3,3,99,142);
    doc.setDrawColor(...orange);doc.setLineWidth(0.35);doc.rect(4.5,4.5,96,139);
    if(typeof brandLogo==="string"&&brandLogo.startsWith("data:image/")){
      try{doc.addImage(brandLogo,undefined,7,6,17,15,"digitech-logo","FAST");}catch(e){}
    }
    doc.setTextColor(...green);doc.setFont("helvetica","bold");doc.setFontSize(7.1);doc.text("DIGITECH FITNESS & WELLNESS LAB",26,10.3);
    doc.setFontSize(5.4);doc.setFont("helvetica","normal");doc.text("Ishiara Branch, Embu County, Kenya",26,14.3);
    doc.setFontSize(4.1);doc.text("Phone: 0701 055 560  |  Web: digitech-fitness-wellness-lab.onrender.com",26,18.1);
    doc.setFontSize(4.2);doc.setTextColor(...muted);doc.text("Where Sweat Writes Success — Grind. Grow. Glow.",26,22.1);
    line(6,25,99,25,orange,0.7);
    doc.setFillColor(...orange);doc.roundedRect(6,27,93,8,1.2,1.2,"F");
    doc.setTextColor(255,255,255);doc.setFont("helvetica","bold");doc.setFontSize(11);doc.text("OFFICIAL CASH RECEIPT",52.5,32.5,{align:"center"});
    doc.setTextColor(...ink);doc.setFont("helvetica","bold");doc.setFontSize(6.2);
    doc.text("Receipt No:",7,42.3);doc.text("Date:",66,42.3);
    line(22,43.1,56,43.1,muted,0.25);line(76,43.1,98,43.1,muted,0.25);
    doc.setFont("helvetica","italic");doc.setFontSize(7.2);doc.text(receiptNo,23,41.8,{maxWidth:32});doc.text(dateNumeric(paidAt),77,41.8,{maxWidth:20});
    doc.setFont("helvetica","bold");doc.setFontSize(6.2);doc.text("Received From:",7,50.2);line(30,51,98,51,muted,0.25);
    doc.setFont("helvetica","italic");fit(customerName,66,8.0,5.0);doc.text(customerName,31,50.6,{maxWidth:66});
    doc.setTextColor(...ink);doc.setFont("helvetica","bold");doc.setFontSize(5.6);doc.text("Payment Mode:",7,59.1);
    const normalizedMethod=method.toLowerCase().replace(/[^a-z]/g,""),selected=normalizedMethod.includes("paybill")?2:normalizedMethod.includes("mpesa")?1:0;
    const modes=[{x:30,label:"Cash"},{x:48,label:"M-Pesa"},{x:69,label:"Paybill"}];
    modes.forEach((m,i)=>{doc.setDrawColor(...green);doc.setLineWidth(0.35);doc.rect(m.x,55.7,3.2,3.2);if(i===selected){doc.setDrawColor(...ink);doc.setLineWidth(0.8);doc.line(m.x+0.5,57.4,m.x+1.3,58.4);doc.line(m.x+1.3,58.4,m.x+2.8,55.9);}doc.setFont("helvetica","normal");doc.setFontSize(5.4);doc.setTextColor(...ink);doc.text(m.label,m.x+4.2,58.4);});
    doc.setDrawColor(93,160,111);doc.setLineWidth(0.35);doc.roundedRect(79,54.5,19,8.2,1,1,"S");
    doc.setTextColor(...green);doc.setFont("helvetica","bold");doc.setFontSize(4.4);doc.text("PAYBILL 507900",88.5,58,{align:"center"});doc.text("A/C 2050329",88.5,60.5,{align:"center"});
    const x0=6,x1=16,x2=79,x3=99,top=65.5,headH=5.5,rowH=5.15;
    doc.setFillColor(...orange);doc.rect(x0,top,x3-x0,headH,"F");
    doc.setTextColor(255,255,255);doc.setFont("helvetica","bold");doc.setFontSize(5.7);
    doc.text("QTY",(x0+x1)/2,top+3.7,{align:"center"});doc.text("DESCRIPTION",x1+2,top+3.7);doc.text("AMOUNT (KES)",x3-1.5,top+3.7,{align:"right"});
    line(x1,top,x1,top+headH+7*rowH,green,0.25);line(x2,top,x2,top+headH+7*rowH,green,0.25);
    doc.setFont("helvetica","italic");doc.setTextColor(...ink);
    for(let i=0;i<7;i++){
      const y=top+headH+(i+1)*rowH;line(x0,y,x3,y,[180,188,181],0.18);
      const item=items[i];if(!item)continue;
      const baseY=top+headH+i*rowH+3.45;
      doc.setFontSize(5.6);doc.text(String(item.qty),(x0+x1)/2,baseY,{align:"center"});
      fit(item.description,60,6.0,4.5);doc.text(doc.splitTextToSize(item.description,60).slice(0,1),x1+2,baseY);
      const itemAmount=item.hasAmount?item.amount:(!itemized&&i===items.length-1?amount:null);
      if(itemAmount!==null&&itemAmount!==undefined){doc.setFont("helvetica","italic");doc.setFontSize(5.5);doc.text(money(itemAmount),x3-1.5,baseY,{align:"right"});}
    }
    if(rawLines.length>7){doc.setFont("helvetica","italic");doc.setFontSize(4.6);doc.setTextColor(...muted);doc.text("Additional items included in total",x1+2,top+headH+7*rowH-1);}
    const totalTop=top+headH+7*rowH+1.2;
    doc.setDrawColor(...orange);doc.setLineWidth(0.45);doc.rect(55,totalTop,44,5.1);doc.rect(55,totalTop+5.1,44,5.5);
    doc.setFont("helvetica","bold");doc.setFontSize(5.8);doc.setTextColor(...green);doc.text("SUBTOTAL:",57,totalTop+3.4);
    doc.setFont("helvetica","italic");doc.setTextColor(...ink);doc.setFontSize(6.4);doc.text(money(subtotal),97.5,totalTop+3.4,{align:"right"});
    doc.setFillColor(...orange);doc.rect(55,totalTop+5.1,44,5.5,"F");
    doc.setFont("helvetica","bold");doc.setFontSize(5.7);doc.setTextColor(255,255,255);doc.text("TOTAL PAID (KES):",56.5,totalTop+8.7);
    doc.setFont("helvetica","bold");doc.setFontSize(6.5);doc.text(money(amount),97.5,totalTop+8.7,{align:"right"});
    const words=amountInWords(amount);doc.setTextColor(...ink);doc.setFont("helvetica","bold");doc.setFontSize(5.4);doc.text("Amount in Words:",7,124.3);
    doc.setFont("helvetica","italic");fit(words,63,5.8,4.3);doc.text(doc.splitTextToSize(words,63).slice(0,2),35,124.3,{lineHeightFactor:1.0});
    doc.setFont("helvetica","bold");doc.setFontSize(5.2);doc.text("Authorized Signature:",7,133.2);line(7,136,69,136,green,0.3);
    doc.setDrawColor(25,55,120);doc.setTextColor(25,55,120);doc.setLineWidth(0.65);doc.ellipse(85,132.5,13,7,"S");doc.ellipse(85,132.5,11.5,5.7,"S");
    doc.setFont("helvetica","bold");doc.setFontSize(7);doc.text("PAID",85,131.8,{align:"center"});
    doc.setFontSize(4.1);doc.text(dateStamp(paidAt),85,134.3,{align:"center"});doc.setFontSize(3.8);doc.text("0701 055 560",85,136.2,{align:"center"});
    doc.setFillColor(...green);doc.rect(5,140,95,4.2,"F");doc.setTextColor(255,255,255);doc.setFont("helvetica","bold");doc.setFontSize(5.1);
    doc.text("Remember: Pain is weakness leaving the body!",52.5,142.8,{align:"center"});
    doc.setTextColor(...orange);doc.setFont("helvetica","bold");doc.setFontSize(4.0);doc.text("DIGITECH FITNESS & WELLNESS LAB  •  ISHIARA BRANCH",52.5,147,{align:"center"});
    doc.save("DigiTech-Official-Receipt-"+receiptNo+".pdf");
  }
  async function loadReceiptBranding(){try{const r=await fetch("/api/site-settings");if(r.ok){const s=await r.json();brandLogo=s.logo||"";}}catch(e){}}
  async function refresh(){
    const results=await Promise.all([api("/api/members"),api("/api/payments"),api("/api/attendance"),api("/api/attendance/revenue-summary")]);
    members=results[0];payments=results[1];attendance=results[2];dailyRevenue=results[3]||dailyRevenue;
    renderOverview();renderMembers();populateMemberSelects();renderWeightTracker();renderPayments();renderReceipts();renderAttendance();
  }
  document.querySelectorAll('input[name="paymentMode"]').forEach(r=>r.addEventListener("change",()=>{if(r.checked) $("pMethod").value=r.value;}));
  $("refreshOverviewAttendance").addEventListener("click",async()=>{try{await refresh();toast("Today’s check-ins refreshed.");}catch(err){toast(err.message);}});
  $("memberSearch").addEventListener("input",renderMembers);
  $("statusFilter").addEventListener("change",renderMembers);
  $("weightSearch").addEventListener("input",renderWeightTracker);
  $("weightGoalFilter").addEventListener("change",renderWeightTracker);
  $("weightChartMember").addEventListener("change",()=>renderWeightChart($("weightChartMember").value));
  $("weightForm").addEventListener("submit",async e=>{
    e.preventDefault();const id=$("wMember").value,weight=Number($("wValue").value),date=$("wDate").value,todayKey=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
    if(!id||!Number.isFinite(weight)||weight<=0||weight>500||!date||date>todayKey){toast("Choose a member, enter a valid weight and use today or an earlier date.");return;}
    const btn=$("saveWeightBtn");btn.disabled=true;btn.textContent="Saving…";
    try{const result=await api("/update-weight/"+encodeURIComponent(id),{method:"POST",body:JSON.stringify({weight,date})});await refresh();$("wMember").value=id;$("weightChartMember").value=id;renderWeightChart(id);$("wValue").value="";toast(result.message||"Weight record saved.");}
    catch(err){toast(err.message);}finally{btn.disabled=false;btn.textContent="Save weight record";}
  });
  wireExclusivePair("mMedicalConditionStatus",value=>{if(value==="No"){setCheckedValues("mMedicalConditions",[]);$("mMedicalConditionDetails").value="";}});
  wireExclusivePair("mMedicationStatus");
  wireExclusivePair("eMedicalConditionStatus",value=>{if(value==="No"){setCheckedValues("eMedicalConditions",[]);$("eMedicalConditionDetails").value="";}});
  wireExclusivePair("eMedicationStatus");
  ["m","e"].forEach(prefix=>document.querySelectorAll('input[name="'+prefix+'MedicalConditions"]').forEach(box=>box.addEventListener("change",()=>{if(box.checked)setChoice(prefix+"MedicalConditionStatus","Yes");})));
  $("mMembershipStartDate").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
  $("mPlan").addEventListener("change",()=>{$("mMembershipFee").value=({Daily:100,Weekly:550,Monthly:2000})[$("mPlan").value];toggleRegistrationMonth();});
  const thisMonth=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"}).slice(0,7);
  $("mSubscriptionMonth").value=thisMonth;$("pSubscriptionMonth").value=thisMonth;
  function toggleRegistrationMonth(){$("mMonthWrap").classList.toggle("hidden",!($("mPlan").value==="Monthly"&&Number($("mMembershipFee").value)>0));}
  $("mMembershipFee").addEventListener("input",toggleRegistrationMonth);toggleRegistrationMonth();
  function toggleSubscriptionMonth(){const m=members.find(x=>x.id===$("pMember").value);$("pMonthWrap").classList.toggle("hidden",!($("pType").value==="membership"&&m&&m.plan==="Monthly"));}
  $("pMember").addEventListener("change",toggleSubscriptionMonth);$("pType").addEventListener("change",toggleSubscriptionMonth);
  $("memberForm").addEventListener("submit",async e=>{
    e.preventDefault();const btn=$("saveMemberBtn");btn.disabled=true;btn.textContent="Saving…";
    const medicalStatus=checkedValues("mMedicalConditionStatus")[0]||"";
    const medicationStatus=checkedValues("mMedicationStatus")[0]||"";
    if(!medicalStatus||!medicationStatus){btn.disabled=false;btn.textContent="Save member";toast("Please answer both health questions: medical condition and current medication.");return;}
    const member={name:$("mName").value.trim(),id:$("mId").value.trim(),phone:$("mPhone").value.trim(),gender:$("mGender").value,medicalConditionStatus:medicalStatus,medicalConditions:checkedValues("mMedicalConditions"),medicalConditionDetails:$("mMedicalConditionDetails").value.trim(),medicationStatus,injuries:$("mInjuries").value.trim(),fitnessGoals:checkedValues("mFitnessGoals"),weight:Number($("mWeight").value),emergencyName:$("mEmergencyName").value.trim(),emergencyPhone:$("mEmergencyPhone").value.trim(),plan:$("mPlan").value,regFee:Number($("mRegFee").value||0),membershipFee:Number($("mMembershipFee").value||0),membershipStartDate:$("mMembershipStartDate").value,subscriptionMonth:$("mSubscriptionMonth").value};
    try{const result=await api("/add-member",{method:"POST",body:JSON.stringify(member)});toast(result.message+" "+(result.smsMessage||""));$("memberForm").reset();$("mRegFee").value=400;$("mMembershipFee").value=100;$("mMembershipStartDate").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});$("mSubscriptionMonth").value=thisMonth;toggleRegistrationMonth();await refresh();showPage("members");}
    catch(err){toast(err.message);}finally{btn.disabled=false;btn.textContent="Save member";}
  });
  function openEdit(id){
    const m=members.find(x=>x.id===id);if(!m)return;
    $("eId").value=m.id;$("eName").value=m.name;$("ePhone").value=m.phone;$("eGender").value=m.gender||"";$("eEmergencyName").value=m.emergencyName||"";$("eEmergencyPhone").value=m.emergencyPhone||"";$("eWeight").value=m.weight;$("ePlan").value=m.plan;$("eRegFee").value=m.regFee;$("eMembershipStartDate").value=String(m.membershipStartDate||m.regDate||"").slice(0,10);$("eMembershipFee").value=m.membershipFee;setChoice("eMedicalConditionStatus",m.medicalConditionStatus||"");setCheckedValues("eMedicalConditions",m.medicalConditions||[]);$("eMedicalConditionDetails").value=m.medicalConditionDetails||"";setChoice("eMedicationStatus",m.medicationStatus||"");$("eInjuries").value=m.injuries||"";setCheckedValues("eFitnessGoals",m.fitnessGoals||[]);$("editModal").classList.remove("hidden");
  }
  $("closeEdit").addEventListener("click",()=>$("editModal").classList.add("hidden"));
  $("editForm").addEventListener("submit",async e=>{
    e.preventDefault();const id=$("eId").value;
    const data={name:$("eName").value.trim(),phone:$("ePhone").value.trim(),gender:$("eGender").value,medicalConditionStatus:checkedValues("eMedicalConditionStatus")[0]||"",medicalConditions:checkedValues("eMedicalConditions"),medicalConditionDetails:$("eMedicalConditionDetails").value.trim(),medicationStatus:checkedValues("eMedicationStatus")[0]||"",injuries:$("eInjuries").value.trim(),fitnessGoals:checkedValues("eFitnessGoals"),emergencyName:$("eEmergencyName").value.trim(),emergencyPhone:$("eEmergencyPhone").value.trim(),weight:Number($("eWeight").value),plan:$("ePlan").value,regFee:Number($("eRegFee").value||0),membershipFee:Number($("eMembershipFee").value||0),membershipStartDate:$("eMembershipStartDate").value,weightDate:new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"})};
    try{await api("/update-member/"+encodeURIComponent(id),{method:"PUT",body:JSON.stringify(data)});$("editModal").classList.add("hidden");await refresh();toast("Member updated.");}catch(err){toast(err.message);}
  });
  async function deleteMember(id){
    const m=members.find(x=>x.id===id);if(!m||!confirm("Delete "+m.name+" and their linked payment and attendance records? This cannot be undone."))return;
    try{await api("/delete-member/"+encodeURIComponent(id),{method:"DELETE"});await refresh();toast("Member deleted.");}catch(err){toast(err.message);}
  }
  async function editPayment(id){
    const p=payments.find(x=>String(x.id)===String(id));if(!p)return;
    const amount=prompt("Correct amount (KSh):",String(p.amount));if(amount===null)return;
    const paidAt=prompt("Date payment was received (YYYY-MM-DD):",String(p.paidAt||"").slice(0,10));if(paidAt===null)return;
    const start=prompt("Coverage start date (YYYY-MM-DD), blank if not applicable:",p.periodStartDate||"");if(start===null)return;
    const end=prompt("Coverage end date (YYYY-MM-DD), blank if not applicable:",p.periodEndDate||"");if(end===null)return;
    const method=prompt("Payment method:",p.method||"Cash");if(method===null)return;
    const reference=prompt("Receipt / transaction reference:",p.reference||"");if(reference===null)return;
    try{await api("/api/payments/"+encodeURIComponent(id),{method:"PUT",body:JSON.stringify({amount:Number(amount),paymentType:p.paymentType,method,reference,paidAt,periodStartDate:start,periodEndDate:end})});await refresh();toast("Payment history corrected.");}catch(err){toast(err.message);}
  }
  $("paymentForm").addEventListener("submit",async e=>{
    e.preventDefault();
    try{
      const memberId=$("pMember").value, amount=Number($("pAmount").value), paymentType=$("pType").value, method=$("pMethod").value, member=members.find(m=>m.id===memberId), subscriptionMonth=$("pSubscriptionMonth").value;
      if(paymentType==="membership"&&member?.plan==="Monthly"&&!subscriptionMonth&&(!$("pPeriodStart").value||!$("pPeriodEnd").value))throw new Error("Select the month covered or enter both coverage dates.");
      if(method==="M-Pesa"){
        if(!member) throw new Error("Select a member first.");
        const result=await api("/api/mpesa/stkpush",{method:"POST",body:JSON.stringify({memberId,amount,paymentType,phone:member.phone,subscriptionMonth})});
        toast(result.message);
        $("pReference").value=result.reference;
        for(let attempt=0;attempt<12;attempt++){
          await new Promise(resolve=>setTimeout(resolve,5000));
          const status=await api("/api/mpesa/status/"+encodeURIComponent(result.reference));
          if(status.status==="success"){await refresh();toast("M-Pesa payment confirmed. Receipt: "+(status.receipt||"saved"));return;}
          if(status.status==="failed"){toast("M-Pesa payment failed: "+(status.description||"Please try again."));return;}
        }
        toast("Payment is still pending. Check the transaction reference in the payment screen shortly.");
        return;
      }
      const result=await api("/api/payments",{method:"POST",body:JSON.stringify({memberId,amount,paymentType,method,reference:$("pReference").value.trim(),subscriptionMonth,paidAt:$("pPaidAt").value,periodStartDate:$("pPeriodStart").value,periodEndDate:$("pPeriodEnd").value})});
      $("paymentForm").reset();$("pPaidAt").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});await refresh();toast(result.message+" "+(result.smsMessage||""));
    }catch(err){toast(err.message);}
  });
  async function attendanceAction(action){
    try{const result=await api("/api/attendance/"+action,{method:"POST",body:JSON.stringify({memberId:$("aMember").value})});await refresh();if(action==="check-in")playAttendanceClick();toast(result.message);}
    catch(err){toast(err.message);}
  }
  $("attendanceForm").addEventListener("submit",e=>{e.preventDefault();attendanceAction("check-in");});
  $("checkoutBtn").addEventListener("click",()=>attendanceAction("check-out"));
  let attendanceScanner=null, scanBusy=false;
  $("startAttendanceScanner").addEventListener("click",async()=>{
    if(!window.Html5Qrcode){toast("QR scanner library could not load. Refresh the page.");return;}
    if(attendanceScanner)return;
    attendanceScanner=new Html5Qrcode("attendanceQrReader");
    try{
      await attendanceScanner.start({facingMode:"environment"},{fps:10,qrbox:{width:230,height:230}},async decoded=>{
        if(scanBusy)return;scanBusy=true;
        try{
          const qr=JSON.parse(decoded);
          if(!qr.memberId||!qr.token)throw new Error("This is not a DigiTech member QR card.");
          const result=await api("/api/attendance/scan",{method:"POST",body:JSON.stringify({memberId:qr.memberId,token:qr.token})});
          $("qrScanStatus").textContent="✓ "+result.name+" — attendance submitted successfully.";
          if($("qrLastCheckin")) $("qrLastCheckin").textContent="✓ "+result.name+" ("+qr.memberId+") checked in by QR just now.";
          playAttendanceClick();toast(result.message);await refresh();
        }catch(err){$("qrScanStatus").textContent=err.message;toast(err.message);}
        finally{setTimeout(()=>{scanBusy=false;},1800);}
      });
      $("qrScanStatus").textContent="Camera active. Hold a member QR card in front of the camera.";
    }catch(err){attendanceScanner=null;$("qrScanStatus").textContent="Camera could not start: "+err.message;toast("Allow camera access and use the secure HTTPS website.");}
  });
  $("stopAttendanceScanner").addEventListener("click",async()=>{
    if(attendanceScanner){try{await attendanceScanner.stop();await attendanceScanner.clear();}catch(_){}attendanceScanner=null;}
    $("qrScanStatus").textContent="Scanner stopped.";
  });

  $("inactiveDaysFilter").addEventListener("change",()=>loadInactiveMembers().catch(err=>toast(err.message)));
  const comebackCampaigns = {
    comeback: "Hi [Member Name], your fitness goals are still within reach. A fresh start can begin with one workout. Your DigiTech gym is ready when you are. - DigiTech Ishiara",
    playful: "Hi [Member Name], we hope your muscles have not forgotten DigiTech! The weights are ready, the energy is waiting and your next workout can start whenever you are. - DigiTech",
    goals: "Hi [Member Name], remember why you started: better health, strength and confidence. Your journey can continue with one small step. See you at DigiTech! - DigiTech Ishiara"
  };
  function updateComebackSmsCount(){
    const message=$("inactiveSmsMessage").value;
    $("inactiveSmsCharCount").textContent="SMS length: "+message.length+" characters · [Member Name] is personalised before sending.";
  }
  $("inactiveCampaignPreset").addEventListener("change",event=>{
    $("inactiveSmsMessage").value=comebackCampaigns[event.target.value]||comebackCampaigns.comeback;
    updateComebackSmsCount();
  });
  $("inactiveSmsMessage").addEventListener("input",updateComebackSmsCount);
  updateComebackSmsCount();
  $("refreshInactiveMembers").addEventListener("click",()=>loadInactiveMembers().then(()=>toast("Inactive member list refreshed.")).catch(err=>toast(err.message)));
  $("sendInactiveSelected").addEventListener("click",()=>sendInactiveSms([...document.querySelectorAll(".inactive-pick:checked")].map(el=>el.value)));
  $("selectAllInactive").addEventListener("change",event=>document.querySelectorAll(".inactive-pick:not(:disabled)").forEach(el=>{el.checked=event.target.checked;}));
  $("inactiveSmsHistoryBtn").addEventListener("click",()=>loadInactiveSmsHistory().catch(err=>toast(err.message)));
  $("egosmsTestButton").addEventListener("click",runEgoSmsTest);
  $("refreshAttendanceNow").addEventListener("click",()=>refreshAttendanceOnly().then(()=>toast("Attendance check-ins refreshed.")).catch(err=>toast(err.message)));
  $("attendanceSearch").addEventListener("input",renderAttendance);
  $("attendanceWeekStart").addEventListener("change",()=>loadWeeklyAttendance().catch(err=>toast(err.message)));
  $("weeklyAttendanceSearch").addEventListener("input",renderWeeklyAttendance);\n  $("weeklyAttendanceBody").addEventListener("click",event=>{const button=event.target.closest("button[data-id]");if(!button)return;if(button.classList.contains("member-week-print"))printMemberWeekly(button.dataset.id);if(button.classList.contains("member-week-download"))downloadMemberWeekly(button.dataset.id);});
  $("currentAttendanceWeek").addEventListener("click",()=>{$("attendanceWeekStart").value="";loadWeeklyAttendance().catch(err=>toast(err.message));});
  $("exportWeeklyAttendance").addEventListener("click",()=>{
    if(!weeklyAttendanceReport){toast("Load a weekly report first.");return;}
    downloadCSV("digitech-weekly-attendance.csv",weeklyExportRows());
  });
  $("printWeeklyAttendance").addEventListener("click",printWeeklyAttendance);

  $("markSelectedPresent").addEventListener("click",async()=>{
    const ids=[...document.querySelectorAll(".attendance-pick:checked")].map(el=>el.value);
    if(!ids.length){toast("Tick at least one member first.");return;}
    let saved=0,failed=[];
    for(const memberId of ids){try{await api("/api/attendance/check-in",{method:"POST",body:JSON.stringify({memberId})});saved++;}catch(err){failed.push(memberId+": "+err.message);}}
    await refresh();
    if(saved>0)playAttendanceClick();
    toast(saved+" member(s) marked present."+ (failed.length?" "+failed.join(" | "):""));
  });
  $("exportAttendance").addEventListener("click",()=>downloadCSV("digitech-attendance.csv",[["Date","Member","Member ID","Check-in","Check-out","Method"],...attendance.map(a=>[a.checkIn,a.name,a.memberId,a.checkIn,a.checkOut||"Still in",a.checkInMethod||"legacy"])]));
  function downloadCSV(name,rows){
    const csv=rows.map(row=>row.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\n");
    const blob=new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);
  }
  $("exportMembers").addEventListener("click",()=>downloadCSV("digitech-members.csv",[["Name","Member ID","Phone","Emergency Contact","Emergency Phone","Weight kg","Plan","Registration Fee","Membership Fee","Registration Date","Expiry"],...members.map(m=>[m.name,m.id,m.phone,m.emergencyName,m.emergencyPhone,m.weight,m.plan,m.regFee,m.membershipFee,m.regDate,m.expiresOn])]));
  $("exportPayments").addEventListener("click",()=>downloadCSV("digitech-payments.csv",[["Date","Member","Member ID","Amount","Type","Method","Reference"],...payments.map(p=>[p.paidAt,p.name,p.memberId,p.amount,p.paymentType,p.method,p.reference])]));
  $("pPaidAt").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
  loadReceiptBranding();
  $("wDate").value=new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
  refresh().catch(err=>{toast(err.message);$("statusSummary").textContent="Dashboard data could not load. Check database connection and refresh.";});
  // Keep the Today's Check-ins list current when members check in from the QR poster.
  setInterval(()=>{if($("page-attendance")?.classList.contains("active")) refreshAttendanceOnly().catch(()=>{});},5000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&$("page-attendance")?.classList.contains("active"))refreshAttendanceOnly().catch(()=>{});});
})();