import {
  BlockTypeSelect, BoldItalicUnderlineToggles, CodeToggle, CreateLink,
  HighlightToggle, InsertCodeBlock, InsertTable, ListsToggle, Separator,
  StrikeThroughSupSubToggles, UndoRedo,
} from '@mdxeditor/editor'

export function EditorToolbar() {
  return (
    <>
      <UndoRedo />
      <Separator />
      <BlockTypeSelect />
      <Separator />
      <BoldItalicUnderlineToggles />
      <StrikeThroughSupSubToggles options={['Strikethrough']} />
      <HighlightToggle />
      <Separator />
      <ListsToggle options={['bullet', 'number', 'check']} />
      <Separator />
      <CreateLink />
      <CodeToggle />
      <InsertCodeBlock />
      <InsertTable />
    </>
  )
}
