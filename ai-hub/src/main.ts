// src/main.ts
// 应用入口 (PRD v1.4 §6.2 + M0-bootstrap §7.1)

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import './assets/main.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.mount('#app')
