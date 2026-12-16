import {monitor} from './ipc'
import { createApp } from 'vue'
import '@fontsource-variable/manrope/index.css'
import './style.css'
import App from './App.vue'
const app=createApp(App)
app.mount('#app')
monitor(()=>app.unmount())
