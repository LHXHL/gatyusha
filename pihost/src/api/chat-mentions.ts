import type {IncomingMessage,ServerResponse} from 'node:http';
import type {AppContext} from './server.ts';
import {ChatReferences,ChatReferenceError} from '../domains/conversations/references.ts';

/** Authentication belongs to routeRequest; models cannot choose an owner scope. */
export async function routeChatMentions(req:IncomingMessage,res:ServerResponse,url:URL,ctx:AppContext,json:(res:ServerResponse,status:number,value:unknown)=>void):Promise<boolean>{
  if(url.pathname!=='/api/chat/mentions')return false;
  if(req.method!=='GET'){json(res,405,{error:'method not allowed'});return true;}
  if([...url.searchParams.keys()].some(key=>!['kind','q','cursor','token'].includes(key))){json(res,400,{error:'引用搜索参数无效'});return true;}
  try{
    json(res,200,await new ChatReferences(ctx.pool).search({kind:url.searchParams.get('kind')??'',q:url.searchParams.get('q')??'',cursor:url.searchParams.get('cursor')??''}));
  }catch(error){if(!(error instanceof ChatReferenceError))throw error;json(res,error.status,{error:error.message});}
  return true;
}
