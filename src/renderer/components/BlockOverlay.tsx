import React from 'react'
import BlockItem from './BlockItem'
import type { Block } from '../utils/promptDetector'

interface Props {
  blocks: Block[]
  visible: boolean
}

export default function BlockOverlay({ blocks, visible }: Props) {
  if (!visible || blocks.length === 0) return null

  return (
    <div className="absolute inset-0 overflow-y-auto bg-term-bg z-10 px-2 py-2">
      {blocks.map(block => (
        <BlockItem key={block.id} block={block} />
      ))}
    </div>
  )
}
