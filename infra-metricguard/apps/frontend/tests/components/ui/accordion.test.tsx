import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect } from 'vitest';
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from '@/components/ui/accordion';

describe('Accordion (shadcn)', () => {
  it('expands content when trigger clicked', async () => {
    const user = userEvent.setup();
    render(
      <Accordion type="single" collapsible>
        <AccordionItem value="q1">
          <AccordionTrigger>Question 1</AccordionTrigger>
          <AccordionContent>Answer 1</AccordionContent>
        </AccordionItem>
      </Accordion>,
    );
    expect(screen.queryByText('Answer 1')).not.toBeVisible();
    await user.click(screen.getByText('Question 1'));
    expect(screen.getByText('Answer 1')).toBeVisible();
  });
});
