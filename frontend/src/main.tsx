import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { engineReady } from './sim'
import './index.css'

// The simulator is the Rust engine, loaded as WebAssembly, so wait for it first.
engineReady.then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
})
