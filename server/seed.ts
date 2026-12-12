import bcrypt from "bcryptjs";
import { db } from "./core";
import { priorities, statuses, types } from "../shared/model";

const people=[
  ["Alex Morgan","alex","Admin"],["Maya Chen","maya","Project Manager"],["Jordan Lee","jordan","Developer"],
  ["Sam Rivera","sam","Developer"],["Nina Patel","nina","Developer"],["Taylor Reed","taylor","Developer"],
  ["Casey Brooks","casey","Reporter"],["Jamie Park","jamie","Reporter"]
];
const projects=[
  {key:"WEB",name:"Website Redesign",color:"#7662de",description:"Redesign the marketing site to make product discovery and onboarding clearer."},
  {key:"APP",name:"Mobile App",color:"#087f73",description:"Improve mobile navigation, onboarding, and offline workflows."},
  {key:"INF",name:"Infrastructure",color:"#b25c18",description:"Build reliable deployment, telemetry, and recovery workflows."}
];
const website=[
  "Define navigation information architecture","Audit existing landing page content","Explore pricing page layouts","Create component inventory",
  "Write customer story briefs","Map responsive breakpoints","Add keyboard navigation to menus","Update homepage hero copy",
  "Design product comparison table","Fix mobile navigation overflow","Set up analytics event taxonomy","Build reusable feature cards",
  "Implement new header and footer","Optimize marketing images","Add accessible pricing toggle","Build product landing page",
  "Improve form error feedback","Review signup flow accessibility","Verify metadata and social previews","Check page performance budget",
  "Review responsive pricing page","Validate redirect rules","Finalize design tokens","Publish typography styles","Set project up in Vite",
  "Add shared icon library","Complete homepage wireframes","Document content guidelines","Ship consent banner","Fix footer link contrast"
];
const mobile=["Prototype offline onboarding","Fix deep-link routing","Introduce account switcher","Add biometric sign-in","Tune animation performance","Test empty inbox state","Improve notification grouping","Draft privacy settings copy","Fix orientation changes","Add downloads list","Review large text layouts","Improve search suggestions","Verify push permissions","Update app icons","Prepare release checklist"];
const infra=["Add deployment health checks","Rotate staging credentials","Track database connection pressure","Automate backup verification","Reduce CI build time","Review retention policy","Create uptime dashboard","Alert on payment queue delays","Document rollback steps","Add service readiness probes","Test backup restoration","Clean up unused images","Create pre-release environment","Review logging coverage","Verify scheduled jobs"];
const titles=[website,mobile,infra];
const offset=(days:number)=>new Date(Date.now()+days*86400000);
async function seed() {
  if (process.env.NODE_ENV === "production") throw new Error("Demo seeding is disabled in production.");
  const demoPassword = process.env.ORBIT_DEMO_PASSWORD;
  if (!demoPassword || new TextEncoder().encode(demoPassword).length > 72 || demoPassword.length < 8)
    throw new Error("Set ORBIT_DEMO_PASSWORD to a password of at least 8 characters and at most 72 UTF-8 bytes.");
  await import("./init-db");
  const password=await bcrypt.hash(demoPassword,12);
  await db.$transaction(async tx=>{
    if(await tx.user.count()) {
      console.log("Database already contains users. Demo seed skipped.");
      return;
    }
    const users=await Promise.all(people.map(([name,mail,role])=>tx.user.create({data:{name,email:mail+"@orbit.test",role,password,preferences:{}}})));
    for(const [i,values] of projects.entries()) {
      const project=await tx.project.create({data:{...values,sequence:titles[i].length,members:{create:users.map(user=>({userId:user.id}))}}});
      const labels=await Promise.all([["Design","#6d4bb5"],["Frontend","#325ca5"],["Accessibility","#08765f"],["Performance","#9a541e"],["Content","#9a4772"]].map(([name,color])=>tx.label.create({data:{projectId:project.id,name,color}})));
      const sprint=i===0?await tx.sprint.create({data:{projectId:project.id,name:"Sprint 04 · Launch readiness",startsAt:offset(-5),endsAt:offset(9),status:"Active",startedAt:offset(-5)}}):null;
      for(const [n,title] of titles[i].entries()) {
        const status=i===0?statuses[n<6?0:n<12?1:n<17?2:n<22?3:4]:statuses[n%5];
        const ticket=await tx.ticket.create({data:{
          projectId:project.id,number:n+1,rank:n+1,title,description:"## Context\n\n"+title+" as part of the "+project.name+" initiative.\n\n## Acceptance criteria\n\n- Review the change with the project team.\n- Verify behavior on desktop and mobile.",
          type:types[(n+1)%4],priority:priorities[[2,1,0,1,3][n%5]],status,reporterId:users[(n+1)%8].id,
          assigneeId:n%7===0?null:users[n%6].id,labels:{connect:[{id:labels[n%labels.length].id}]},
          dueDate:n%3===0?offset(n%13-3):null,estimate:2+n%6,sprintId:sprint && n>=10&&n<26?sprint.id:null,
          createdAt:offset(n%12-18),resolvedAt:status==="Done"?offset(-(n%8)):null
        }});
        await tx.activity.create({data:{ticketId:ticket.id,actorId:ticket.reporterId,action:"Created ticket",detail:{title},createdAt:ticket.createdAt}});
        if(n%3===0) await tx.comment.create({data:{ticketId:ticket.id,authorId:users[1].id,body:"Let's review the acceptance criteria during our next project check-in."}});
        if(n===12 && i===0) await tx.notice.create({data:{ticketId:ticket.id,userId:users[0].id,kind:"assignment",message:"Maya assigned you to "+title}});
      }
    }
  },{timeout:30000});
  console.log("Demo account: alex@orbit.test");
}
seed().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>db.$disconnect());
