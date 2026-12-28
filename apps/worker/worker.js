import {default as openNextWorker} from './.open-next/worker.js';
import {runLogRetention} from './app/lib/log-retention';
export default {
  async fetch(request,env,ctx){return openNextWorker.fetch(request,env,ctx);},
  async scheduled(event,env,ctx){
    try{await runLogRetention(env.DB,'system');}
    catch(error){console.error('Scheduled audit retention did not finish');}
  },
};
