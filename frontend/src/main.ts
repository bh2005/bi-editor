import { createPinia } from 'pinia'
import { createApp } from 'vue'

import App from './App.vue'
import './assets/app.css'
import { initTheme } from './theme'

initTheme()
createApp(App).use(createPinia()).mount('#app')
