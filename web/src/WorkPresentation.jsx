import React,{useEffect,useRef,useState} from 'react';
import {TrendingUp,Coins,Wallet,Receipt,Landmark,ShieldCheck,PiggyBank,CalendarDays,Gauge,Scale,Download,RefreshCw,Plus,Save,Check,Trash2,Upload,LogOut,ArrowRight} from 'lucide-react';

function metricIcon(label){
 if(/enasarco/i.test(label))return ShieldCheck;
 if(/netto|incass|disponib/i.test(label))return Wallet;
 if(/inps|impost|irpef|iva|contribut/i.test(label))return Landmark;
 if(/costi|spes|carburante|autostrada|rate auto/i.test(label))return Receipt;
 if(/accanton|fabbisogno|eccedenza|residuo/i.test(label))return PiggyBank;
 if(/stima|proiezion|previs/i.test(label))return TrendingUp;
 if(/fatturato|provvigioni/i.test(label))return Coins;
 if(/mesi|ann[io]|rata/i.test(label))return CalendarDays;
 if(/margine|limite|percentual/i.test(label))return Gauge;
 return Scale;
}
export function FiscalMetric({label,value,emphasis=false}){
 const Icon=metricIcon(label);
 return <div className={`metric${emphasis?' economic-emphasis':''}`}><small>{label}</small><strong>{String(value)}</strong><Icon className="metric-icon" size={28} aria-hidden="true"/></div>;
}
export function ActionIcon({label}){
 const Icon=/scarica|esporta/i.test(label)?Download:/aggiorna/i.test(label)?RefreshCw:/aggiungi/i.test(label)?Plus:/salva/i.test(label)?Save:/elimina/i.test(label)?Trash2:/carica|import/i.test(label)?Upload:/esci/i.test(label)?LogOut:/conferma|chiusura/i.test(label)?Check:/registra|incassata/i.test(label)?ArrowRight:null;
 return Icon?<Icon className="action-icon" size={15} aria-hidden="true"/>:null;
}
export function TableStatus({text,column}){
 const state=String(text);
 const type=state==='STOP'?'danger':state==='VAI'?'success':/^(Da verificare|Da concordare \(mono\))$/.test(state)?'warning':null;
 return type?<span className={`status-badge status-${type}`}>{state}</span>:text;
}
// Keep the departing dialog just long enough for the reference design's exit animation.
// Closing surfaces are inert and hidden from assistive technology immediately.
export function AnimatedBackdrop({show,children}){
 const [retained,setRetained]=useState(Boolean(show));
 const content=useRef(children);
 if(show)content.current=children;
 useEffect(()=>{
  if(show){setRetained(true);return;}
  if(!retained)return;
  const delay=window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:130;
  const timer=setTimeout(()=>setRetained(false),delay);
  return()=>clearTimeout(timer);
 },[show,retained]);
 if(!show&&!retained)return null;
 return <div className={`modal-backdrop${!show?' is-closing':''}`} aria-hidden={!show||undefined} inert={!show?'':undefined}>{show?children:content.current}</div>;
}
