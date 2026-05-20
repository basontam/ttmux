import React, { useEffect, useState } from 'react'
import { completionEngine } from '../utils/completionEngine'

interface Props {
  suggestion: string | null
  input: string
  visible: boolean
}

export default function TabCompletion({ suggestion, input, visible }: Props) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (input) setCount(completionEngine.countSuggestions(input))
    else setCount(0)
  }, [input, suggestion])

  if (!visible || !suggestion || !input) return null
  if (!suggestion.toLowerCase().startsWith(input.toLowerCase())) return null

  const suffix = suggestion.slice(input.length)
  if (!suffix) return null

  return (
    <div className="absolute bottom-0 left-0 right-0 px-3 py-1 bg-surface border-t border-border-subtle z-20 pointer-events-none">
      <div className="flex items-center gap-2 text-xs">
        <span className="text-accent-green">{'»'}</span>
        <span className="text-text-muted font-mono">{input}</span>
        <span className="text-text-placeholder italic font-mono">{suffix}</span>
        <span className="ml-auto text-text-placeholder text-[10px]">
          {count > 1
            ? `Tab to accept · Shift+Tab to cycle (${count} matches)`
            : 'Tab to accept'}
        </span>
      </div>
    </div>
  )
}
