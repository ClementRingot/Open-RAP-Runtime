@EndUserText.label: 'Maintain Travel Status Code Text'
@AccessControl.authorizationCheck: #NOT_REQUIRED
@Metadata.allowExtensions: true
define view entity ZRT_C_StatusText
  as projection on ZRT_I_StatusText
{
      @ObjectModel.text.element: [ 'LanguageName' ]
      @Consumption.valueHelpDefinition: [ { entity: { name: 'I_Language', element: 'Language' } } ]
  key Langu,
  key StatusCode,
      Text,
      LocalLastChangedAt,
      SingletonID,
      _LanguageText.LanguageName : localized,
      _Status    : redirected to parent ZRT_C_Status,
      _StatusAll : redirected to ZRT_C_Status_S
}
