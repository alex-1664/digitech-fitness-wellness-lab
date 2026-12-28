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
    const amount=Math.max(0,Number(p.receiptAmount??p.amount??0)),method=String(p.receiptMethod||p.method||"Cash");
    const paidAt=String(p.receiptPaidAt||p.paidAt||new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"})).slice(0,10);
    const d=new Date(paidAt+"T12:00:00"),dateText=isNaN(d)?"—":[String(d.getDate()).padStart(2,"0"),String(d.getMonth()+1).padStart(2,"0"),d.getFullYear()].join("/");
    const stampDate=isNaN(d)?"—":d.toLocaleDateString("en-KE",{timeZone:"Africa/Nairobi",day:"2-digit",month:"short",year:"numeric"}).toUpperCase();
    const cash=n=>Number(n||0).toLocaleString("en-KE",{minimumFractionDigits:2,maximumFractionDigits:2});
    const rawNo=String(p.receiptNumber||p.id||"").replace(/^DG-/i,""),receiptNo=/^\d+$/.test(rawNo)?rawNo.padStart(5,"0"):"DG-"+rawNo.slice(-8).toUpperCase();
    const customer=String(p.receiptName||p.name||"—").trim();
    const orange=[239,91,25],green=[19,74,45],navy=[23,39,66],muted=[105,115,108],pale=[224,230,222],white=[255,255,255];
    const ln=(x1,y1,x2,y2,c=green,w=.25)=>{doc.setDrawColor(...c);doc.setLineWidth(w);doc.line(x1,y1,x2,y2);};
    const fit=(s,width,size,min=4.1)=>{let z=size;doc.setFontSize(z);while(z>min&&doc.getTextWidth(String(s))>width){z-=.2;doc.setFontSize(z);}return z;};
    const mid=(s,y,size,color=green,font="bold")=>{doc.setFont("helvetica",font);doc.setFontSize(size);doc.setTextColor(...color);doc.text(String(s),52.5,y,{align:"center"});};
    const diamond=(x,y,r,c)=>{doc.setDrawColor(...c);doc.setLineWidth(.45);ln(x,y-r,x+r,y,c,.45);ln(x+r,y,x,y+r,c,.45);ln(x,y+r,x-r,y,c,.45);ln(x-r,y,x,y-r,c,.45);};
    const bike=(x,y)=>{doc.setDrawColor(...pale);doc.setLineWidth(.8);doc.circle(x,y,5,"S");doc.circle(x+17,y,5,"S");ln(x,y,x+8,y-13,pale,.8);ln(x+8,y-13,x+17,y,pale,.8);ln(x,y,x+17,y,pale,.8);ln(x+8,y-13,x+4,y-19,pale,.8);ln(x+4,y-19,x+11,y-19,pale,.8);ln(x+8,y-13,x+17,y-18,pale,.8);};
    const treadmill=(x,y)=>{doc.setDrawColor(...pale);doc.setLineWidth(.8);ln(x,y,x+25,y,pale,.8);ln(x+2,y-2,x+8,y-22,pale,.8);ln(x+8,y-22,x+21,y-22,pale,.8);ln(x+21,y-22,x+25,y,pale,.8);ln(x+8,y-22,x+4,y-26,pale,.8);ln(x+4,y-26,x+20,y-26,pale,.8);};
    // Branded paper, double frame and corner geometry.
    doc.setFillColor(...white);doc.rect(0,0,105,148,"F");
    doc.setDrawColor(...green);doc.setLineWidth(.8);doc.rect(2.5,2.5,100,143);
    doc.setDrawColor(...orange);doc.setLineWidth(.35);doc.rect(4,4,97,140);
    [[5,5,1,1],[100,5,-1,1],[5,143,1,-1],[100,143,-1,-1]].forEach(([x,y,fx,fy])=>{doc.setFillColor(...orange);doc.triangle(x,y,x+fx*8,y,x,y+fy*8,"F");doc.setFillColor(...green);doc.triangle(x+fx*9,y,x+fx*15,y,x+fx*9,y+fy*6,"F");diamond(x+fx*18,y+fy*9,2,green);});
    for(let y=50;y<125;y+=15){diamond(5.5,y,2,orange);diamond(99.5,y,2,green);}
    // Centered official logo and full gym identity.
    if(typeof brandLogo==="string"&&brandLogo.startsWith("data:image/")){try{doc.addImage(brandLogo,undefined,41,5,23,16,"digitech-logo","FAST");}catch(e){}}
    else {mid("DIGITECH",14,12,green);mid("FITNESS & WELLNESS LAB",18,4.8,navy);}
    mid("DIGITECH FITNESS & WELLNESS LAB",25,9,green);
    mid("Ishiara Branch, Embu County, Kenya",29,6,navy);
    mid("0701 055 560  |  digitech-fitness-wellness-lab.onrender.com",33,4.1,navy,"normal");
    mid("Where Sweat Writes Success — Grind. Grow. Glow.",37.2,5.1,green);
    // Orange title ribbon with green patterned ends.
    doc.setFillColor(...green);doc.rect(7,39.5,91,7.5,"F");doc.setFillColor(...orange);doc.rect(21,39.5,63,7.5,"F");
    [10,14,18,87,91,95].forEach((x,i)=>diamond(x,43.25,1.6,white));
    mid("OFFICIAL CASH RECEIPT",44.8,9.2,white);
    // Receipt number, date and customer.
    doc.setTextColor(...navy);doc.setFont("helvetica","bold");doc.setFontSize(5.8);doc.text("Receipt No:",7,53.7);doc.text("Date:",65,53.7);
    ln(22,54.4,56,54.4,muted,.25);ln(75,54.4,98,54.4,muted,.25);
    doc.setFont("helvetica","italic");doc.setFontSize(7.1);doc.text(receiptNo,23,53.2,{maxWidth:31});doc.text(dateText,76,53.2,{maxWidth:21});
    doc.setFont("helvetica","bold");doc.setFontSize(5.8);doc.text("Received From:",7,60.3);ln(29,61,98,61,muted,.25);
    doc.setFont("helvetica","italic");fit(customer,67,7.4,5);doc.text(customer,30,60,{maxWidth:67});
    // Payment selection and official M-Pesa details.
    doc.setFont("helvetica","bold");doc.setFontSize(5.2);doc.setTextColor(...navy);doc.text("Payment Mode:",7,67.8);
    const mode=method.toLowerCase().replace(/[^a-z]/g,""),selected=mode.includes("paybill")?2:mode.includes("mpesa")?1:0;
    [{x:30,t:"Cash"},{x:48,t:"M-Pesa"},{x:69,t:"Paybill"}].forEach((v,i)=>{doc.setDrawColor(...green);doc.rect(v.x,64.7,3.1,3.1);if(i===selected){doc.setDrawColor(15,55,130);doc.setLineWidth(.8);doc.line(v.x+.4,66.2,v.x+1.2,67.2);doc.line(v.x+1.2,67.2,v.x+2.8,65);}doc.setFont("helvetica","normal");doc.setFontSize(5.2);doc.setTextColor(...navy);doc.text(v.t,v.x+4,67.2);});
    doc.setDrawColor(...green);doc.roundedRect(79,63.5,19,7.8,1,1,"S");doc.setFont("helvetica","bold");doc.setFontSize(4.0);doc.setTextColor(...green);doc.text("M-PESA PAYBILL",88.5,66.7,{align:"center"});doc.setFontSize(4.35);doc.text("507900 | A/C 2050329",88.5,69.2,{align:"center"});
    // Item rows accept: quantity | description | amount; plain descriptions remain safe.
    const desc=String(p.description||receiptDescription(p)||"").split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    let items=desc.map(t=>{const a=t.split("|").map(s=>s.trim());if(a.length>=3&&Number.isFinite(Number(a[a.length-2]))&&Number.isFinite(Number(a[a.length-1])))return{qty:Number(a[a.length-2]),description:a.slice(0,-2).join(" | "),amount:Number(a[a.length-1]),priced:true};const m=t.match(/^(.*?)\s+(?:KES|KSh)?\s*([\d,]+(?:\.\d{1,2})?)$/i);if(m)return{qty:1,description:m[1],amount:Number(m[2].replace(/,/g,"")),priced:true};return{qty:1,description:t,amount:null,priced:false};});
    if(!items.length)items=[{qty:1,description:"Gym payment",amount,priced:true}];
    const fullyPriced=items.every(x=>x.priced);if(!fullyPriced&&items.length>1)items=items.map((x,i)=>({...x,amount:i===items.length-1?amount:null}));if(items.length===1&&!items[0].priced)items[0]={...items[0],amount,priced:true};
    items=items.slice(0,5);const subtotal=fullyPriced?items.reduce((n,x)=>n+Number(x.amount||0),0):amount;
    // Soft gym-equipment watermark, placed behind the ruled item area.
    bike(16,103);treadmill(42,104);doc.setDrawColor(...pale);doc.setLineWidth(1);ln(73,91,94,91,pale,1);ln(78,86,78,96,pale,1);ln(89,86,89,96,pale,1);
    // Orange table heading, green rules and clear amounts.
    const left=7,right=98,top=72.2,head=5.2,row=5.5,qx=17,ax=78;
    doc.setFillColor(...orange);doc.rect(left,top,right-left,head,"F");doc.setTextColor(...white);doc.setFont("helvetica","bold");doc.setFontSize(5.6);
    doc.text("QTY",12,top+3.5,{align:"center"});doc.text("DESCRIPTION",qx+2,top+3.5);doc.text("AMOUNT (KES)",96,top+3.5,{align:"right"});
    ln(qx,top,qx,top+head+5*row,green,.3);ln(ax,top,ax,top+head+5*row,green,.3);
    for(let i=0;i<5;i++){const yy=top+head+(i+1)*row;ln(left,yy,right,yy,[135,153,139],.22);const it=items[i];if(!it)continue;const base=top+head+i*row+3.55;doc.setTextColor(...navy);doc.setFont("helvetica","italic");doc.setFontSize(5.5);doc.text(String(it.qty||1),12,base,{align:"center"});fit(it.description,58,5.9,4.4);doc.text(doc.splitTextToSize(it.description,58).slice(0,1),qx+2,base);if(it.amount!==null&&it.amount!==undefined){doc.setFontSize(5.5);doc.text(cash(it.amount),96,base,{align:"right"});}}
    // Right-aligned subtotal and highlighted paid total.
    const totalY=top+head+5*row+1;doc.setDrawColor(...orange);doc.setLineWidth(.4);doc.rect(52,totalY,46,5.3);doc.rect(52,totalY+5.3,46,5.7);
    doc.setFont("helvetica","bold");doc.setFontSize(5.5);doc.setTextColor(...navy);doc.text("SUBTOTAL:",54,totalY+3.5);doc.setFontSize(5.9);doc.text(cash(subtotal),96,totalY+3.5,{align:"right"});
    doc.setFillColor(...orange);doc.rect(52,totalY+5.3,46,5.7,"F");doc.setFontSize(5.6);doc.setTextColor(...white);doc.text("TOTAL PAID (KES):",53.5,totalY+9.1);doc.setFontSize(6);doc.text(cash(amount),96,totalY+9.1,{align:"right"});
    // Amount in words, signature line and blue official PAID seal.
    const words=amountInWords(amount);doc.setTextColor(...navy);doc.setFont("helvetica","bold");doc.setFontSize(5.1);doc.text("Amount in Words:",7,119);doc.setFont("helvetica","italic");fit(words,65,5.5,4.1);doc.text(doc.splitTextToSize(words,65).slice(0,2),32,119,{lineHeightFactor:1});
    doc.setFont("helvetica","bold");doc.setFontSize(5);doc.text("Authorized Signature & Official Stamp:",7,128.6);ln(7,133.7,63,133.7,green,.3);
    doc.setDrawColor(23,55,130);doc.setTextColor(23,55,130);doc.setLineWidth(.65);doc.ellipse(82,129,14,7.2,"S");doc.ellipse(82,129,12.3,5.8,"S");
    doc.setFont("helvetica","bold");doc.setFontSize(7);doc.setTextColor(205,35,40);doc.text("PAID",82,128.4,{align:"center"});doc.setTextColor(23,55,130);doc.setFontSize(3.6);doc.text("DATE: "+stampDate,82,131,{align:"center"});doc.text("TEL: 0701 055 560",82,133,{align:"center"});
    // Branded footer.
    doc.setFillColor(...orange);doc.rect(7,138.4,91,.7,"F");doc.setFillColor(...green);doc.rect(7,139.1,91,4.1,"F");mid("Remember: Pain is weakness leaving the body!",142,4.9,white);
    doc.save("DigiTech-Official-Receipt-"+receiptNo+".pdf");
  }
  async function loadReceiptBranding(){try{const r=await fetch("/api/site-settings");if(r.ok){const s=await r.json();brandLogo=s.logo||"";}}catch(e){}}
  async function refresh(){
    // Load the member directory independently so a secondary dashboard API failure
    // cannot make all registered members appear to have disappeared.
    const results=await Promise.allSettled([
      api("/api/members"),
      api("/api/payments"),
      api("/api/attendance"),
      api("/api/attendance/revenue-summary")
    ]);
    if(results[0].status==="rejected") throw results[0].reason;
    members=Array.isArray(results[0].value)?results[0].value:[];
    const warnings=[];
    if(results[1].status==="fulfilled") payments=Array.isArray(results[1].value)?results[1].value:[];
    else warnings.push("payments");
    if(results[2].status==="fulfilled") attendance=Array.isArray(results[2].value)?results[2].value:[];
    else warnings.push("attendance");
    if(results[3].status==="fulfilled") dailyRevenue=results[3].value||dailyRevenue;
    else warnings.push("daily revenue");
    renderOverview();renderMembers();populateMemberSelects();renderWeightTracker();renderPayments();renderReceipts();renderAttendance();
    if(warnings.length) toast("Members loaded. Some dashboard data could not load: "+warnings.join(", ")+".");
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