import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@mdxeditor/editor/style.css'
import '@editnod/react-mdxeditor/styles.css'
import './demo.css'
import { App } from './App.js'

const search = new URLSearchParams(location.search)
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App startInReview={search.has('review')} startInMarks={search.has('marks')} />
  </StrictMode>,
)
