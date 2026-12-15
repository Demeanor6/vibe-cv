from django.contrib import admin
from .models import PortfolioCase, SiteConfig

admin.site.register(SiteConfig)
admin.site.register(PortfolioCase)
