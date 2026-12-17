@EndUserText.label: 'Travel Status Code Text'
@AccessControl.authorizationCheck: #NOT_REQUIRED
@ObjectModel.dataCategory: #TEXT
define view entity ZRT_I_StatusText
  as select from zrt_statust
  association [1..1] to ZRT_I_Status_S as _StatusAll on $projection.SingletonID = _StatusAll.SingletonID
  association to parent ZRT_I_Status as _Status on $projection.StatusCode = _Status.StatusCode
  association [0..*] to I_LanguageText as _LanguageText on $projection.Langu = _LanguageText.LanguageCode
{
      @Semantics.language: true
  key langu                 as Langu,
  key status_code           as StatusCode,
      @Semantics.text: true
      text                  as Text,
      @Semantics.systemDateTime.localInstanceLastChangedAt: true
      local_last_changed_at as LocalLastChangedAt,
      1                     as SingletonID,
      _StatusAll,
      _Status,
      _LanguageText
}
