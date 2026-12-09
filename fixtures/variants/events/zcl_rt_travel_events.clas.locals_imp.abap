CLASS lcl_travel_events DEFINITION INHERITING FROM cl_abap_behavior_event_handler.
  PRIVATE SECTION.
    METHODS on_created FOR ENTITY EVENT created FOR Travel~TravelCreated.
    METHODS on_changed FOR ENTITY EVENT changed FOR Travel~DescriptionChanged.
ENDCLASS.

CLASS lcl_travel_events IMPLEMENTATION.
  METHOD on_created.
    MODIFY ENTITIES OF zrt_r_travel
      ENTITY Travel
        UPDATE FIELDS ( Description )
        WITH VALUE #( FOR travel IN created ( TravelUUID = travel-TravelUUID Description = |Consumed by { sy-uname }| ) ).
  ENDMETHOD.

  METHOD on_changed.
    " not in the late save phase: BEHAVIOR_ILLEGAL_STATEMENT
    RAISE ENTITY EVENT zrt_r_travel~TravelCreated FROM VALUE #( FOR c IN changed ( %key-TravelUUID = c-%key-TravelUUID ) ).
  ENDMETHOD.
ENDCLASS.
