import { cn } from '@/lib/utils'
import { IconTile } from '@/components/ui/icon'

interface EmptyStateProps {
  emoji: string
  title: string
  body: string
  action?: React.ReactNode
  className?: string
}

export default function EmptyState({ emoji, title, body, action, className }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center py-14 text-center px-6', className)}>
      <IconTile e={emoji} className="size-20 rounded-3xl text-4xl mb-4" />
      <p className="text-base font-semibold text-foreground mb-1">{title}</p>
      <p className="text-sm text-muted-foreground max-w-xs">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}
