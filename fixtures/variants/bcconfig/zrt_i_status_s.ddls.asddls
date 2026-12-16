@EndUserText.label: 'Travel Status Code Singleton'
@AccessControl.authorizationCheck: #NOT_REQUIRED
define root view entity ZRT_I_Status_S
  as select from I_Language
    left outer join zrt_status on 0 = 0
  composition [0..*] of ZRT_I_Status as _Status
{
  key 1                                as SingletonID,
      max( zrt_status.last_changed_at ) as LastChangedAtMax,
      _Status
}
where
  I_Language.Language = $session.system_language
