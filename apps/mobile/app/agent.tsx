import React,{useEffect,useState}from"react";
import{SafeAreaView,ScrollView,View,Text,TextInput,Pressable,StyleSheet}from"react-native";
import{router}from"expo-router";
import{WorkspaceHero,MobileFeedback}from"../src/components/WorkspaceHero";
import{requestWithSession,requestWithSessionOrQueue,signOut}from"../src/session";
import{OfflineQueuePanel}from"../src/components/OfflineQueuePanel";
type AgentProfile={id:string;fullName:string;agentCode:string;status:string;geographyNote?:string|null};
export default function Agent(){
 const[profileState,setProfileState]=useState<"loading"|"missing"|"ready"|"error">("loading"),[profile,setProfile]=useState<AgentProfile|null>(null),[name,setName]=useState(""),[area,setArea]=useState(""),[message,setMessage]=useState("Loading…"),[busy,setBusy]=useState(false);
 async function load(){try{const p=await requestWithSession<AgentProfile>("GET","/agents/me");setProfile(p);setName(p.fullName);setArea(p.geographyNote??"");setProfileState("ready");setMessage("");return true}catch(e){const status=(e as {status?:number}).status;setProfile(null);setProfileState(status===404?"missing":"error");setMessage(status===404?"Create your agent profile to begin.":status===401?"Sign in to access your agent workspace.":e instanceof Error?e.message:"Unable to load agent profile");return false}}
 useEffect(()=>{void load()},[]);
 async function create(){if(name.trim().length<2)return;setBusy(true);try{await requestWithSession("POST","/agents/me",{fullName:name.trim(),geographyNote:area.trim()||undefined,preferredLanguage:"kn"});const refreshed=await load();if(refreshed)setMessage("Agent profile submitted. Operations will review your registration.");else setMessage("Registration was submitted, but the account could not be refreshed. Check its status before trying again.")}catch(e){setMessage(e instanceof Error?e.message:"Registration failed")}finally{setBusy(false)}}
 async function updateProfile(){
  if(!profile||name.trim().length<2)return;
  setBusy(true);
  try{
   const result=await requestWithSessionOrQueue("PATCH","/agents/me",{
    fullName:name.trim(),geographyNote:area.trim()||undefined,
   },"agent");
   if(result.queued)setMessage("Profile change saved securely on this device. It will sync when the connection is available.");
   else {await load();setMessage("Agent profile updated.");}
  }catch(e){setMessage(e instanceof Error?e.message:"Unable to update agent profile");}
  finally{setBusy(false);}
 }
 return <SafeAreaView style={s.safe}><ScrollView contentContainerStyle={s.page}>
  <WorkspaceHero category="Agent" title="Community partnerships" description="Support local service providers with verified referrals and onboarding."/>
  <OfflineQueuePanel role="agent"/><View style={s.nav}><Pressable onPress={()=>router.push("/workspaces")}><Text style={s.link}>Workspaces</Text></Pressable><Pressable onPress={()=>void signOut().then(()=>router.replace("/login"))}><Text style={s.link}>Sign out</Text></Pressable></View>
  {!!message&&<MobileFeedback message={message} kind={message.startsWith("Loading")?"info":message.includes("profile submitted")?"success":"error"}/>}
  {profileState==="error"&&<Pressable style={s.btn} onPress={()=>router.replace("/login")}><Text style={s.white}>Sign in to continue</Text></Pressable>}{profileState==="missing"?<View style={s.card}><Text style={s.heading}>Become a local community agent</Text><TextInput style={s.input} value={name} placeholder="Full name" maxLength={150} onChangeText={setName}/><TextInput style={s.input} value={area} placeholder="Taluk / service area" maxLength={200} onChangeText={setArea}/><Pressable disabled={busy||name.trim().length<2} style={s.btn} onPress={()=>void create()}><Text style={s.white}>Create agent profile</Text></Pressable></View>:profileState==="ready"&&profile?
  <View style={s.card}><Text style={s.heading}>{profile.fullName}</Text><Text>Status: {profile.status}</Text>
  <TextInput style={s.input} value={name} maxLength={150} placeholder="Full name" onChangeText={setName}/>
  <TextInput style={s.input} value={area} maxLength={200} placeholder="Taluk / service area" onChangeText={setArea}/>
  <Pressable disabled={busy||name.trim().length<2} style={s.btn} onPress={()=>void updateProfile()}><Text style={s.white}>Save profile changes</Text></Pressable>
  <Text style={s.muted}>Your agent referral code</Text><Text selectable style={s.code}>{profile.agentCode}</Text><Text style={s.muted}>Share this code with providers when they submit their verification application. Attribution is validated by the backend.</Text><Text style={s.muted}>{profile.geographyNote||""}</Text></View>:null}
  <View style={s.card}><Text style={s.heading}>Agent-assisted onboarding</Text><Text style={s.muted}>Direct third-party onboarding and incentives are not yet supported by the existing API. Providers must create their own profile and submit verification with your referral code.</Text></View>
 </ScrollView></SafeAreaView>
}
const s=StyleSheet.create({safe:{flex:1,backgroundColor:"#FFF9F4"},page:{padding:18,paddingBottom:42},title:{fontSize:25,fontWeight:"900",color:"#704014"},heading:{fontSize:18,fontWeight:"800",marginBottom:8},nav:{flexDirection:"row",flexWrap:"wrap",gap:16,marginVertical:16},link:{color:"#087A4B",fontWeight:"700"},card:{padding:18,borderRadius:15,backgroundColor:"#fff",marginVertical:8,borderColor:"#F0DDD0",borderWidth:1},input:{borderWidth:1,borderColor:"#E7CFBA",padding:12,borderRadius:8,marginTop:10},btn:{backgroundColor:"#087A4B",padding:12,borderRadius:10,marginTop:12},white:{textAlign:"center",color:"#fff",fontWeight:"800"},notice:{color:"#98551A"},muted:{color:"#657369",lineHeight:20,marginTop:8},code:{fontSize:22,letterSpacing:1,color:"#087A4B",fontWeight:"900",marginVertical:12,flexShrink:1}});
