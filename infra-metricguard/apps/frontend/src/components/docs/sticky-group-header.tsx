type Props = { title: string; description: string };

export function StickyGroupHeader({ title, description }: Props) {
  return (
    <div className='sticky top-[64px] z-20 -mx-2 mb-1 border-b border-border/60 bg-background/95 px-2 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80'>
      <h3 className='text-lg font-semibold'>{title}</h3>
      <p className='mt-0.5 text-xs text-muted-foreground'>{description}</p>
    </div>
  );
}
