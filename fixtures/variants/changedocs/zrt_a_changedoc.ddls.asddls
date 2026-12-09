@EndUserText.label: 'Item of a change document'
define abstract entity ZRT_A_ChangeDoc
{
  ChangeNumber    : abap.char(10);
  ObjectId        : abap.char(90);
  UserName        : abap.char(12);
  TableName       : abap.char(30);
  FieldName       : abap.char(30);
  ChangeIndicator : abap.char(1);
  OldValue        : abap.char(254);
  NewValue        : abap.char(254);
}
